import { getDb } from "../../../db/index";
import { StaffAuthError, requireSameOrigin, getStaffConfig, staffCookie } from "../../../lib/staff-auth.ts";
import { createInvite, deviceCookie, enrollDevice, listDevices, requireAccess, requireAdmin, requireAdminSession, revokeDevice, staffGames, forgetDevice } from "../../../lib/device-auth.ts";
import { loadEffectiveStaffConfig } from "../../../lib/admin-auth.ts";
import { enforceLimit } from "../../../lib/request-limits.ts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
function json(value: unknown, status = 200) { return Response.json(value, { status, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" } }); }
function failure(error: unknown) {
  if (error instanceof StaffAuthError) {
    const response = json({ error: error.message, code: error.code }, error.status);
    if (error.retryAfter) response.headers.set("Retry-After", String(error.retryAfter));
    return response;
  }
  console.error("Device request failed", error instanceof Error ? error.name : "unknown");
  return json({ error: "端末の登録を確認できませんでした。少し待ってからお試しください。" }, 503);
}
export async function GET(request: Request) {
  try {
    await enforceLimit(request, "bingo-lookup");
    const db = getDb();
    const params = new URL(request.url).searchParams;
    if (params.get("view") === "games") {
      const access = params.get("admin") === "1" ? requireAdminSession(request, await loadEffectiveStaffConfig(db)) : await requireAccess(db, request);
      return json({ access, games: await staffGames(db, access) });
    }
    requireAdmin(request, await loadEffectiveStaffConfig(db));
    return json({ devices: await listDevices(db) });
  } catch (error) { return failure(error); }
}
export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    if (!request.headers.get("Content-Type")?.startsWith("application/json")) throw new StaffAuthError("送信形式を確認できません。", 415, "INVALID_INPUT");
    if (Number(request.headers.get("Content-Length") || 0) > 2048) throw new StaffAuthError("入力が長すぎます。", 413, "INVALID_INPUT");
    const raw = await request.text();
    if (Buffer.byteLength(raw) > 2048) throw new StaffAuthError("入力が長すぎます。", 413, "INVALID_INPUT");
    let body;
    try { body = JSON.parse(raw); } catch { throw new StaffAuthError("入力を読み取れません。", 400, "INVALID_INPUT"); }
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new StaffAuthError("入力を確認できません。", 400, "INVALID_INPUT");
    await enforceLimit(request, "bingo-login");
    // Older open tabs still render the removed renewal action. Explain the update
    // before admin step-up, without changing registration or session cookies.
    if (body.action === "renew-self") throw new StaffAuthError("社内端末の利用日数制限はなくなりました。この画面は古いため、ブラウザーでページを再読み込みして最新の管理画面を開いてください。", 409, "CLIENT_UPDATE_REQUIRED");
    const config = getStaffConfig();
    const db = getDb();
    if (body.action === "forget") {
      await forgetDevice(db, request, config);
      const response = json({ ok: true });
      response.headers.append("Set-Cookie", deviceCookie(""));
      return response;
    }
    const admin = body.action === "accept" ? null : requireAdmin(request, await loadEffectiveStaffConfig(db, config));
    if (body.action === "invite") return json(await createInvite(db, body.kind, body.gameCode, admin!, config));
    if (body.action === "revoke") return json(await revokeDevice(db, body.id, admin!));
    if (body.action === "register-self" || body.action === "accept") {
      const result = await enrollDevice(db, body.name, body.invite, admin, config);
      const response = json({ device: result.device });
      response.headers.append("Set-Cookie", deviceCookie(result.token, result.device.expiresAt));
      // An invitation never inherits a previous administrator session.
      if (body.action === "accept") response.headers.append("Set-Cookie", staffCookie("", 0));
      return response;
    }
    throw new StaffAuthError("操作を確認できません。", 400, "INVALID_INPUT");
  } catch (error) { return failure(error); }
}
