import { randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { StaffAuthError, getStaffConfig, validStaffPassword, type StaffConfig } from "./staff-auth.ts";

type AuthDatabase = { query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> };
type PasswordChange = { currentPassword?: unknown; newPassword?: unknown; confirmPassword?: unknown };
const HASH_PREFIX = "scrypt-v1$32768$8$3$";
const HASH_PATTERN = /^scrypt-v1\$32768\$8\$3\$([A-Za-z0-9_-]{43})\$([A-Za-z0-9_-]{86})$/;
const VERSION_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function unavailable() { return new StaffAuthError("管理者ログインの設定を確認できません。", 503, "STAFF_AUTH_UNAVAILABLE"); }

/** Load on every admin authorization: no cache may retain a revoked session epoch. */
export async function loadEffectiveStaffConfig(db: AuthDatabase, bootstrap = getStaffConfig()): Promise<StaffConfig> {
  const { rows: [row] } = await db.query("SELECT password_hash, version FROM bingo_admin_credentials WHERE id = 'admin'");
  if (!row) return bootstrap;
  if (typeof row.password_hash !== "string" || !HASH_PATTERN.test(row.password_hash)
    || typeof row.version !== "string" || !VERSION_PATTERN.test(row.version)) throw unavailable();
  return { ...bootstrap, passwordHash: row.password_hash, credentialVersion: row.version };
}

function derive(password: string, salt: Buffer): Promise<Buffer> {
  // OWASP scrypt profile: 32 MiB, r=8, p=3. Fixed parameters avoid unbounded work.
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }, (error, result) => error ? reject(error) : resolve(result));
  });
}

export async function verifyAdminPassword(password: unknown, config: StaffConfig): Promise<boolean> {
  if (typeof password !== "string" || password.length > 512) return false;
  if (!config.passwordHash && !config.credentialVersion) return validStaffPassword(password, config);
  const match = config.passwordHash?.match(HASH_PATTERN);
  if (!match || !config.credentialVersion || !VERSION_PATTERN.test(config.credentialVersion)) throw unavailable();
  const expected = Buffer.from(match[2], "base64url");
  const actual = await derive(password, Buffer.from(match[1], "base64url"));
  return timingSafeEqual(actual, expected);
}

export function validateNewAdminPassword(password: unknown): asserts password is string {
  const hasSymbol = typeof password === "string" && Array.from(password).some(char => {
    const code = char.charCodeAt(0);
    return (code >= 33 && code <= 47) || (code >= 58 && code <= 64) || (code >= 91 && code <= 96) || (code >= 123 && code <= 126);
  });
  if (typeof password !== "string" || password.length < 12 || password.length > 128
    || !/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/[0-9]/.test(password)
    || !hasSymbol || /[\u0000-\u001f\u007f]/.test(password)) {
    throw new StaffAuthError("新しいパスワードは、半角の大文字・小文字・数字・記号をすべて含む12〜128文字にしてください。", 400, "PASSWORD_POLICY_REJECTED");
  }
}

export async function changeAdminPassword(db: AuthDatabase, config: StaffConfig, input: PasswordChange, actorId: string, now = Date.now()) {
  validateNewAdminPassword(input.newPassword);
  if (input.newPassword !== input.confirmPassword) throw new StaffAuthError("確認用のパスワードが一致していません。", 400, "PASSWORD_CONFIRMATION_MISMATCH");
  if (!await verifyAdminPassword(input.currentPassword, config)) throw new StaffAuthError("現在のパスワードをご確認ください。", 401, "CURRENT_PASSWORD_INCORRECT");
  if (input.newPassword === input.currentPassword) throw new StaffAuthError("現在とは異なるパスワードを設定してください。", 400, "PASSWORD_UNCHANGED");
  const salt = randomBytes(32);
  const passwordHash = HASH_PREFIX + salt.toString("base64url") + "$" + (await derive(input.newPassword, salt)).toString("base64url");
  const credentialVersion = randomUUID();
  // One statement makes the CAS, old-session revocation and audit indivisible.
  // The initial INSERT cannot overwrite a concurrently installed first password.
  const { rows } = await db.query(`
    WITH changed AS (
      INSERT INTO bingo_admin_credentials (id, password_hash, version, updated_at)
      SELECT 'admin', $1, $2, $3
      WHERE $4::text IS NULL OR EXISTS (SELECT 1 FROM bingo_admin_credentials WHERE id = 'admin' AND version = $4)
      ON CONFLICT (id) DO UPDATE SET password_hash = EXCLUDED.password_hash,
        version = EXCLUDED.version, updated_at = EXCLUDED.updated_at
      WHERE bingo_admin_credentials.version = $4
      RETURNING version
    ), audited AS (
      INSERT INTO bingo_device_audit (id, action, actor_id, target_id, at)
      SELECT $5, 'password-changed', $6, 'admin', $3 FROM changed
    ) SELECT version FROM changed
  `, [passwordHash, credentialVersion, now, config.credentialVersion ?? null, randomUUID(), actorId]);
  if (!rows.length) throw new StaffAuthError("パスワードが別の画面で変更されました。新しいパスワードでログインしてください。", 409, "PASSWORD_CHANGED");
  return { config: { ...config, passwordHash, credentialVersion }, changedAt: now };
}
