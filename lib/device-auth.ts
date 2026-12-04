import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { getStaffConfig, readStaffSession, StaffAuthError, STAFF_COOKIE, type StaffConfig } from "./staff-auth.ts";
import type { BingoDatabase } from "./bingo-store.ts";
import { loadEffectiveStaffConfig } from "./admin-auth.ts";

export const DEVICE_COOKIE = "__Host-utage_device";
export const DEVICE_COOKIE_MS = 400 * 24 * 60 * 60 * 1000;
export const INVITE_MS = 10 * 60 * 1000;
export const ADMIN_MS = 10 * 60 * 1000;
export type StaffAccess = { id: string; name: string; kind: "admin" | "company" | "event"; gameCode: string | null; expiresAt: number | null };
type DeviceRow = { id: string; name: string; kind: "company" | "event"; game_code: string | null; expires_at: string | number | null };
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const randomToken = () => randomBytes(32).toString("base64url");
export const credentialTag = (config: StaffConfig) => createHmac("sha256", config.secret).update("devices:" + config.password).digest("hex");
export function cookieValue(request: Request, name: string) {
  const matches = (request.headers.get("cookie") || "").split(";").map(s => s.trim()).filter(s => s.startsWith(name + "="));
  return matches.length === 1 ? matches[0].slice(name.length + 1) : "";
}
export function deviceCookie(token: string, expiresAt: number | null = 0, now = Date.now()) {
  const lifetime = !token ? 0 : expiresAt === null ? DEVICE_COOKIE_MS : Math.min(DEVICE_COOKIE_MS, expiresAt - now);
  return `${DEVICE_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${Math.max(0, Math.floor(lifetime / 1000))}`;
}
export function requireAdminSession(request: Request, config: StaffConfig, now = Date.now()) {
  const session = readStaffSession(request, config, now);
  if (!session) throw new StaffAuthError("管理者パスワードを入力してログインしてください。", 401, "ADMIN_AUTH_REQUIRED");
  return { id: "admin:" + hash(cookieValue(request, STAFF_COOKIE)), name: "管理者の端末", kind: "admin" as const, gameCode: null, expiresAt: session.expiresAt };
}
export function requireAdmin(request: Request, config: StaffConfig, now = Date.now()) {
  const session = readStaffSession(request, config, now);
  if (!session || now - session.issuedAt >= ADMIN_MS) throw new StaffAuthError("端末管理には、管理者パスワードをもう一度入力してください。", 401, "ADMIN_AUTH_REQUIRED");
  return { id: "admin:" + hash(cookieValue(request, STAFF_COOKIE)), name: "管理者の端末", kind: "admin" as const, gameCode: null, expiresAt: session.expiresAt };
}
export async function readAccess(db: BingoDatabase, request: Request, config = getStaffConfig(), now = Date.now()): Promise<StaffAccess | null> {
  // A revoked device must never fall back to an older password session.
  const hasDevice = (request.headers.get("cookie") || "").split(";").some(s => s.trim().startsWith(DEVICE_COOKIE + "="));
  if (hasDevice) {
    const token = cookieValue(request, DEVICE_COOKIE);
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    const { rows: [row] } = await db.query<DeviceRow>(`
      WITH active AS (
        SELECT d.* FROM bingo_staff_devices d
        WHERE token_hash = $1 AND credential_tag = $2 AND revoked_at IS NULL AND (kind = 'company' OR d.expires_at > $3)
          AND (kind = 'company' OR EXISTS (SELECT 1 FROM bingo_games g WHERE g.code = d.game_code AND g.expires_at > $3 AND NOT COALESCE((g.data->>'closed')::boolean, false)))
      ), touched AS (
        UPDATE bingo_staff_devices SET last_seen_at = $3 WHERE id IN (SELECT id FROM active WHERE last_seen_at < $3 - 300000)
      ) SELECT id, name, kind, game_code, expires_at FROM active
    `, [hash(token), credentialTag(config), now]);
    return row ? { id: row.id, name: row.name, kind: row.kind, gameCode: row.game_code, expiresAt: row.kind === "company" ? null : Number(row.expires_at) } : null;
  }
  const session = readStaffSession(request, await loadEffectiveStaffConfig(db, config), now);
  return session ? { id: "admin:" + hash(cookieValue(request, STAFF_COOKIE)), name: "管理者の端末", kind: "admin", gameCode: null, expiresAt: session.expiresAt } : null;
}
export type DeviceCheckReason = "none" | "duplicate" | "malformed" | "unknown" | "revoked" | "mismatch" | "ended" | "active";
export type DeviceCheck = { reason: DeviceCheckReason; cookieCount: number; name?: string; revokedAt?: number };
/**
 * Read-only explanation of why readAccess found no registration. It never changes
 * access, never touches last_seen_at and never returns token or credential values.
 * Only the holder of a registration token can learn that registration's name.
 */
export async function diagnoseDeviceCookie(db: BingoDatabase, request: Request, config = getStaffConfig(), now = Date.now()): Promise<DeviceCheck> {
  const parts = (request.headers.get("cookie") || "").split(";").map(s => s.trim()).filter(Boolean);
  const cookieCount = parts.length;
  const matches = parts.filter(s => s.startsWith(DEVICE_COOKIE + "="));
  if (!matches.length) return { reason: "none", cookieCount };
  if (matches.length > 1) return { reason: "duplicate", cookieCount };
  const token = matches[0].slice(DEVICE_COOKIE.length + 1);
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return { reason: "malformed", cookieCount };
  const { rows: [row] } = await db.query<{ name: string; kind: string; revoked_at: string | number | null; tag_ok: boolean; usable: boolean }>(`
    SELECT d.name, d.kind, d.revoked_at, d.credential_tag = $2 AS tag_ok,
      (d.kind = 'company' OR (d.expires_at > $3 AND EXISTS (SELECT 1 FROM bingo_games g WHERE g.code = d.game_code AND g.expires_at > $3 AND NOT COALESCE((g.data->>'closed')::boolean, false)))) AS usable
    FROM bingo_staff_devices d WHERE d.token_hash = $1`, [hash(token), credentialTag(config), now]);
  if (!row) return { reason: "unknown", cookieCount };
  if (row.revoked_at !== null) return { reason: "revoked", cookieCount, name: row.name, revokedAt: Number(row.revoked_at) };
  if (!row.tag_ok) return { reason: "mismatch", cookieCount };
  if (!row.usable) return { reason: "ended", cookieCount, name: row.name };
  return { reason: "active", cookieCount, name: row.name };
}
export async function requireAccess(db: BingoDatabase, request: Request, config = getStaffConfig(), now = Date.now()) {
  const access = await readAccess(db, request, config, now);
  if (!access) throw new StaffAuthError("登録を確認できません。管理者に端末の登録を依頼するか、ログインしてください。", 401, "STAFF_AUTH_REQUIRED");
  return access;
}
export function requireGameAccess(access: StaffAccess, code: string) {
  if (access.kind === "event" && access.gameCode !== code) throw new StaffAuthError("この端末は登録したイベントだけで利用できます。", 403, "DEVICE_SCOPE_REJECTED");
}
export async function staffGames(db: BingoDatabase, access: StaffAccess, now = Date.now()) {
  const { rows } = await db.query(`SELECT code, data->>'title' AS title, data->>'status' AS status,
    (data->>'round')::int AS round, (data->>'createdAt')::bigint AS created_at
    FROM bingo_games WHERE expires_at > $1 AND NOT COALESCE((data->>'closed')::boolean, false)
      AND ($2::text IS NULL OR code = $2) ORDER BY (data->>'createdAt')::bigint DESC LIMIT 50`, [now, access.gameCode]);
  return rows;
}
export async function hostActor(db: BingoDatabase, code: string, access: StaffAccess) {
  requireGameAccess(access, code);
  const { rows: [row] } = await db.query<{ owner_hash: string }>("SELECT owner_hash FROM bingo_games WHERE code = $1 AND expires_at > $2", [code, Date.now()]);
  if (!row) throw new StaffAuthError("ゲームが見つからないか、保存期限を過ぎています。", 404, "GAME_NOT_FOUND");
  return row.owner_hash;
}
function deviceName(value: unknown) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 32 || /[\u0000-\u001f\u007f]/.test(value)) throw new StaffAuthError("端末名を32文字以内で入力してください。", 400, "INVALID_INPUT");
  return value.trim();
}
export async function createInvite(db: BingoDatabase, kind: unknown, code: unknown, admin: StaffAccess, config = getStaffConfig(), now = Date.now()) {
  if (kind !== "company" && kind !== "event") throw new StaffAuthError("端末の利用範囲を選んでください。", 400, "INVALID_INPUT");
  if (kind === "event" && (typeof code !== "string" || !/^[A-Z2-9]{6}$/.test(code))) throw new StaffAuthError("対象のイベントを選んでください。", 400, "INVALID_INPUT");
  const token = randomToken(), id = randomUUID();
  const { rows: [row] } = await db.query(`
    WITH added AS (
      INSERT INTO bingo_device_invites (id, token_hash, credential_tag, kind, game_code, created_at, expires_at)
      SELECT $1, $2, $3, $4, $5, $6, $7
      WHERE (SELECT count(*) FROM bingo_device_invites WHERE expires_at > $6 AND used_at IS NULL) < 30
      AND ($4 = 'company' OR EXISTS (SELECT 1 FROM bingo_games WHERE code = $5 AND expires_at > $6 AND NOT COALESCE((data->>'closed')::boolean, false)))
      RETURNING id, expires_at
    ), audit AS (INSERT INTO bingo_device_audit (id, action, actor_id, target_id, at) SELECT $8, 'invite-created', $9, id, $6 FROM added)
    SELECT * FROM added`, [id, hash(token), credentialTag(config), kind, kind === "event" ? code : null, now, now + INVITE_MS, randomUUID(), admin.id]);
  if (!row) throw new StaffAuthError("登録リンクが上限に達したか、イベントが終了しています。10分後に確認してください。", 409, "INVITE_UNAVAILABLE");
  return { id, token, expiresAt: now + INVITE_MS, kind, gameCode: kind === "event" ? code : null };
}
export async function enrollDevice(db: BingoDatabase, nameValue: unknown, inviteValue: unknown, admin: StaffAccess | null, config = getStaffConfig(), now = Date.now()) {
  const name = deviceName(nameValue), token = randomToken(), id = randomUUID();
  if (!admin && (typeof inviteValue !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(inviteValue))) throw new StaffAuthError("登録リンクを読み取り直してください。", 400, "INVALID_INVITE");
  // The conditional UPDATE consumes a link exactly once, including simultaneous claims.
  // The device and audit record are inserted in the same SQL statement/transaction.
  const { rows: [row] } = await db.query<DeviceRow>(`
    WITH claimed AS (
      UPDATE bingo_device_invites i SET used_at = $1
      WHERE $2::boolean = false AND token_hash = $3 AND credential_tag = $4 AND used_at IS NULL AND expires_at > $1
        AND (kind = 'company' OR EXISTS (SELECT 1 FROM bingo_games g WHERE g.code = i.game_code AND g.expires_at > $1 AND NOT COALESCE((g.data->>'closed')::boolean, false)))
      RETURNING kind, game_code
    ), scope AS (
      SELECT kind, game_code FROM claimed UNION ALL SELECT 'company', NULL::text WHERE $2
    ), added AS (
      INSERT INTO bingo_staff_devices (id, token_hash, credential_tag, name, kind, game_code, created_at, expires_at, last_seen_at)
      SELECT $5, $6, $4, $7, kind, game_code, $1,
        CASE WHEN kind = 'company' THEN NULL ELSE (SELECT expires_at FROM bingo_games WHERE code = game_code) END, $1
      FROM scope RETURNING id, name, kind, game_code, expires_at
    ), audit AS (INSERT INTO bingo_device_audit (id, action, actor_id, target_id, at) SELECT $8, 'registered', $9, id, $1 FROM added)
    SELECT * FROM added`, [now, !!admin, hash(String(inviteValue || "")), credentialTag(config), id, hash(token), name, randomUUID(), admin?.id || "invitation"]);
  if (!row) throw new StaffAuthError("登録リンクは使用済みか期限切れです。管理者に新しいリンクを依頼してください。", 410, "INVALID_INVITE");
  return { device: { id: row.id, name: row.name, kind: row.kind, gameCode: row.game_code, expiresAt: row.kind === "company" ? null : Number(row.expires_at) }, token };
}
export async function revokeDevice(db: BingoDatabase, id: unknown, admin: StaffAccess, now = Date.now()) {
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/.test(id)) throw new StaffAuthError("端末を選び直してください。", 400, "INVALID_INPUT");
  const { rows } = await db.query(`WITH changed AS (
    UPDATE bingo_staff_devices SET revoked_at = $2 WHERE id = $1 AND revoked_at IS NULL RETURNING id
    ), audit AS (INSERT INTO bingo_device_audit (id, action, actor_id, target_id, at) SELECT $3, 'revoked', $4, id, $2 FROM changed)
    SELECT id FROM changed`, [id, now, randomUUID(), admin.id]);
  return { revoked: rows.length > 0 };
}
export async function forgetDevice(db: BingoDatabase, request: Request, config = getStaffConfig(), now = Date.now()) {
  const access = await readAccess(db, request, config, now);
  if (access && access.kind !== "admin") await revokeDevice(db, access.id, access, now);
}
export async function listDevices(db: BingoDatabase, config = getStaffConfig(), now = Date.now()) {
  const { rows } = await db.query(`SELECT d.id, d.name, d.kind, d.game_code AS "gameCode", d.created_at AS "createdAt",
    CASE WHEN d.kind = 'company' THEN NULL ELSE d.expires_at END AS "expiresAt", d.last_seen_at AS "lastSeenAt", d.revoked_at AS "revokedAt",
    (d.revoked_at IS NULL AND (d.kind = 'company' OR d.expires_at > $1) AND d.credential_tag = $2 AND (d.kind = 'company' OR EXISTS
      (SELECT 1 FROM bingo_games g WHERE g.code = d.game_code AND g.expires_at > $1 AND NOT COALESCE((g.data->>'closed')::boolean, false)))) AS active
    FROM bingo_staff_devices d ORDER BY d.created_at DESC LIMIT 200`, [now, credentialTag(config)]);
  return rows;
}
