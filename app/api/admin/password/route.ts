import { createHash } from "node:crypto";
import { getDb } from "../../../../db/index";
import { changeAdminPassword, loadEffectiveStaffConfig } from "../../../../lib/admin-auth.ts";
import { cookieValue } from "../../../../lib/device-auth.ts";
import { enforceLimit } from "../../../../lib/request-limits.ts";
import { StaffAuthError, STAFF_COOKIE, getStaffConfig, readStaffSession, requireSameOrigin, createStaffToken, staffCookie, consumeLoginAttempt } from "../../../../lib/staff-auth.ts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function json(value: unknown, status = 200, extra: Record<string, string> = {}) {
  return Response.json(value, { status, headers: {
    "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff", ...extra,
  } });
}

async function readInput(request: Request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("Content-Type") ?? "")) throw new StaffAuthError("送信形式を確認できません。", 415, "INVALID_INPUT");
  const maxBytes = 4096;
  const tooLarge = () => new StaffAuthError("入力が長すぎます。", 413, "INVALID_INPUT");
  if (Number(request.headers.get("Content-Length") ?? 0) > maxBytes) throw tooLarge();
  const reader = request.body?.getReader();
  if (!reader) throw new StaffAuthError("入力を確認できません。", 400, "INVALID_INPUT");
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > maxBytes) { await reader.cancel(); throw tooLarge(); }
      chunks.push(chunk.value);
    }
  } finally { reader.releaseLock(); }
  let body: unknown;
  try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new StaffAuthError("入力を読み取れません。", 400, "INVALID_INPUT"); }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new StaffAuthError("入力を確認できません。", 400, "INVALID_INPUT");
  return body as { currentPassword?: unknown; newPassword?: unknown; confirmPassword?: unknown };
}

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const bootstrap = getStaffConfig();
    if (!process.env.DATABASE_URL) throw new StaffAuthError("管理者ログインの準備ができていません。", 503, "STAFF_AUTH_UNAVAILABLE");
    await enforceLimit(request, "bingo-login");
    const input = await readInput(request);
    const db = getDb();
    const config = await loadEffectiveStaffConfig(db, bootstrap);
    // Re-entering the current password supplies fresh authentication even when the
    // existing 12-hour administrator session is older than the step-up window.
    if (!readStaffSession(request, config)) throw new StaffAuthError("管理者としてログインしてください。", 401, "ADMIN_AUTH_REQUIRED");
    if (process.env.VERCEL !== "1" && process.env.BINGO_RATE_LIMIT_MODE !== "vercel") await consumeLoginAttempt(db);
    const actorId = "admin:" + createHash("sha256").update(cookieValue(request, STAFF_COOKIE)!).digest("hex");
    const changed = await changeAdminPassword(db, config, input, actorId);
    const session = createStaffToken(changed.config);
    return json({ changed: true, authenticated: true, admin: true, adminFresh: true, expiresAt: session.expiresAt }, 200, { "Set-Cookie": staffCookie(session.token) });
  } catch (error) {
    if (error instanceof StaffAuthError) return json({ error: error.message, code: error.code }, error.status,
      error.retryAfter ? { "Retry-After": String(error.retryAfter) } : {});
    console.error("Administrator password change failed", error instanceof Error ? error.name : "unknown");
    return json({ error: "パスワードを変更できませんでした。少し待ってからお試しください。", code: "STAFF_AUTH_UNAVAILABLE" }, 503);
  }
}
