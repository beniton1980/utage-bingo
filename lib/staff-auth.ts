import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const STAFF_COOKIE = "__Host-utage_staff";
export const STAFF_SESSION_MS = 12 * 60 * 60 * 1000;
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_ATTEMPTS = 20;

type AuthEnvironment = Record<string, string | undefined>;
export type StaffConfig = { password: string; secret: string; passwordHash?: string; credentialVersion?: string };
export type StaffSession = { issuedAt: number; expiresAt: number };
type SignedSession = StaffSession & { purpose: "utage-staff"; version: 1; nonce: string; credential: string };
type LoginDatabase = { query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> };

export class StaffAuthError extends Error {
  status: number;
  code: string;
  retryAfter?: number;
  constructor(message: string, status: number, code: string, retryAfter?: number) {
    super(message); this.status = status; this.code = code; this.retryAfter = retryAfter;
  }
}

/** This build is for the staff-owned deployment only. There is no free/public bypass. */
export function getStaffConfig(env: AuthEnvironment = process.env): StaffConfig {
  const mode = env.BINGO_DEPLOYMENT_MODE ?? "self-use";
  const password = env.BINGO_STAFF_PASSWORD ?? "";
  const secret = env.BINGO_SESSION_SECRET ?? "";
  if (mode !== "self-use" || password.length < 16 || password.length > 512 || secret.length < 32 || secret.length > 512 || password === secret) {
    throw new StaffAuthError("管理者ログインの準備ができていません。", 503, "STAFF_AUTH_UNAVAILABLE");
  }
  return { password, secret };
}

function hmac(secret: string, value: string) { return createHmac("sha256", secret).update(value).digest("base64url"); }
function equalStrings(a: string, b: string) {
  const left = createHash("sha256").update(a).digest();
  const right = createHash("sha256").update(b).digest();
  return timingSafeEqual(left, right);
}
export function validStaffPassword(password: unknown, config: StaffConfig) {
  // Hashes have the same fixed length even for an incorrect-length password.
  // Stored credentials must go through async verifyAdminPassword, never this bootstrap check.
  return !config.passwordHash && !config.credentialVersion && typeof password === "string" && password.length <= 512 && equalStrings(password, config.password);
}

function sessionCredential(config: StaffConfig) {
  // Preserve existing sessions until the first password change. A random epoch then
  // revokes all prior admin sessions without making a password hash a bearer secret.
  return hmac(config.secret, config.credentialVersion ? "credential-version:" + config.credentialVersion : "credential:" + config.password);
}

export function createStaffToken(config: StaffConfig, now = Date.now()) {
  const payload: SignedSession = {
    version: 1, purpose: "utage-staff", issuedAt: now, expiresAt: now + STAFF_SESSION_MS,
    nonce: randomBytes(24).toString("base64url"), credential: sessionCredential(config),
  };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return { token: body + "." + hmac(config.secret, "session:" + body), expiresAt: payload.expiresAt };
}

export function verifyStaffToken(token: string, config: StaffConfig, now = Date.now()): StaffSession | null {
  if (token.length > 2048 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const [body, signature] = token.split(".");
  if (!equalStrings(signature, hmac(config.secret, "session:" + body))) return null;
  try {
    const session: SignedSession = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (session.version !== 1 || session.purpose !== "utage-staff"
      || !Number.isSafeInteger(session.issuedAt) || !Number.isSafeInteger(session.expiresAt)
      || session.issuedAt > now + 60_000 || session.expiresAt <= now
      || session.expiresAt - session.issuedAt !== STAFF_SESSION_MS
      || typeof session.nonce !== "string" || !/^[A-Za-z0-9_-]{32}$/.test(session.nonce)
      || typeof session.credential !== "string"
      || !equalStrings(session.credential, sessionCredential(config))) return null;
    return { issuedAt: session.issuedAt, expiresAt: session.expiresAt };
  } catch { return null; }
}

export function readStaffSession(request: Request, config: StaffConfig, now = Date.now()): StaffSession | null {
  const header = request.headers.get("cookie") || "";
  const matches = header.split(";").map(part => part.trim()).filter(part => part.startsWith(STAFF_COOKIE + "="));
  // Duplicate session cookies are rejected rather than selecting an ambiguous one.
  if (matches.length !== 1) return null;
  return verifyStaffToken(matches[0].slice(STAFF_COOKIE.length + 1), config, now);
}

export function hasStaffSession(request: Request, now = Date.now(), env: AuthEnvironment = process.env): boolean {
  try { return readStaffSession(request, getStaffConfig(env), now) !== null; }
  catch { return false; }
}

export function requireStaffSession(request: Request, now = Date.now(), env: AuthEnvironment = process.env): StaffSession {
  const session = readStaffSession(request, getStaffConfig(env), now);
  if (!session) throw new StaffAuthError("管理者としてログインしてください。", 401, "STAFF_AUTH_REQUIRED");
  return session;
}

function expectedAppOrigin(request: Request, env: AuthEnvironment): string {
  const configured = env.BINGO_APP_ORIGIN;
  if (!configured) return new URL(request.url).origin;
  try {
    const url = new URL(configured);
    const loopback = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    const localHttp = url.protocol === "http:" && loopback && env.VERCEL !== "1"
      && (env.NODE_ENV !== "production" || env.BINGO_LOCAL_PREVIEW === "1");
    // Exact origins only: no credentials, path, trailing slash, query, fragment,
    // comma-separated list, or guessing from forwarded/Host headers.
    if (configured !== url.origin || url.username || url.password || (url.protocol !== "https:" && !localHttp)) throw new Error("Invalid app origin");
    return url.origin;
  } catch {
    throw new StaffAuthError("接続先の設定を確認できません。管理者にご確認ください。", 503, "ORIGIN_CONFIGURATION_INVALID");
  }
}

export function requireSameOrigin(request: Request, env: AuthEnvironment = process.env) {
  const origin = request.headers.get("Origin");
  if (!origin || origin !== expectedAppOrigin(request, env) || request.headers.get("Sec-Fetch-Site") === "cross-site") {
    throw new StaffAuthError("この画面から操作をやり直してください。", 403, "ORIGIN_REJECTED");
  }
}

export function staffCookie(token: string, maxAge = STAFF_SESSION_MS / 1000) {
  // __Host- prevents Domain cookies; Secure is retained even in local verification.
  return `${STAFF_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${Math.max(0, Math.floor(maxAge))}`;
}

/** One atomic shared counter protects every server instance, without retaining IP addresses. */
export async function consumeLoginAttempt(db: LoginDatabase, now = Date.now()): Promise<void> {
  const { rows: [row] } = await db.query(`
    INSERT INTO bingo_staff_login_limits (bucket, window_started, attempts)
    VALUES ('staff-login', $1, 1)
    ON CONFLICT (bucket) DO UPDATE SET
      attempts = CASE WHEN bingo_staff_login_limits.window_started <= $1 - $2
        THEN 1 ELSE LEAST(bingo_staff_login_limits.attempts + 1, $3 + 1) END,
      window_started = CASE WHEN bingo_staff_login_limits.window_started <= $1 - $2
        THEN $1 ELSE bingo_staff_login_limits.window_started END
    RETURNING window_started, attempts
  `, [now, LOGIN_WINDOW_MS, LOGIN_ATTEMPTS]);
  if (!row || !Number.isFinite(Number(row.attempts))) throw new Error("Login rate limit unavailable");
  if (Number(row.attempts) > LOGIN_ATTEMPTS) {
    const retryAfter = Math.max(1, Math.ceil((Number(row.window_started) + LOGIN_WINDOW_MS - now) / 1000));
    throw new StaffAuthError("ログインの試行が続いています。しばらく待ってからお試しください。", 429, "STAFF_LOGIN_RATE_LIMIT", retryAfter);
  }
}
