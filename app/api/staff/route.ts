import { getDb } from "../../../db/index";
import { enforceLimit } from "../../../lib/request-limits.ts";
import { readAccess, deviceCookie, cookieValue, diagnoseDeviceCookie, ADMIN_MS, DEVICE_COOKIE } from "../../../lib/device-auth.ts";
import { loadEffectiveStaffConfig, verifyAdminPassword } from "../../../lib/admin-auth.ts";
import {
  StaffAuthError, getStaffConfig, readStaffSession, requireSameOrigin,
  createStaffToken, staffCookie, consumeLoginAttempt,
} from "../../../lib/staff-auth.ts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function json(value: unknown, status = 200, extra: Record<string, string> = {}) {
  return Response.json(value, { status, headers: {
    "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff", ...extra,
  } });
}
function failure(error: unknown) {
  if (error instanceof StaffAuthError) return json({ error: error.message, code: error.code }, error.status,
    error.retryAfter ? { "Retry-After": String(error.retryAfter) } : {});
  console.error("Staff authentication request failed", error instanceof Error ? error.name : "unknown");
  return json({ error: "ログインを確認できませんでした。少し待ってからお試しください。", code: "STAFF_AUTH_UNAVAILABLE" }, 503);
}

export async function GET(request: Request) {
  try {
    const bootstrap = getStaffConfig();
    if (!process.env.DATABASE_URL) return json({ authenticated: false, configured: false });
    await enforceLimit(request, "bingo-lookup");
    const config = await loadEffectiveStaffConfig(getDb(), bootstrap);
    const session = readStaffSession(request, config);
    const access = await readAccess(getDb(), request, bootstrap);
    // Diagnosis is read-only and only explains a missing registration; it never grants access.
    // A failed diagnosis must not turn a normal "not registered" answer into an error.
    const deviceCheck = access ? undefined : await diagnoseDeviceCookie(getDb(), request, bootstrap).catch(() => undefined);
    const response = json({ authenticated: !!access, configured: true, admin: !!session, adminFresh: !!session && Date.now() - session.issuedAt < ADMIN_MS,
      access, ...(access ? { expiresAt: access.expiresAt } : { deviceCheck }) });
    const token = cookieValue(request, DEVICE_COOKIE);
    if (access?.kind === "company" && token) response.headers.append("Set-Cookie", deviceCookie(token, null));
    return response;
  } catch (error) {
    if (error instanceof StaffAuthError && error.code === "STAFF_AUTH_UNAVAILABLE") return json({ authenticated: false, configured: false });
    return failure(error);
  }
}

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const bootstrap = getStaffConfig();
    if (!process.env.DATABASE_URL) throw new StaffAuthError("管理者ログインの準備ができていません。", 503, "STAFF_AUTH_UNAVAILABLE");
    if (!request.headers.get("Content-Type")?.startsWith("application/json")) throw new StaffAuthError("送信形式を確認できません。", 415, "INVALID_INPUT");
    if (Number(request.headers.get("Content-Length") || 0) > 2048) throw new StaffAuthError("入力が長すぎます。", 413, "INVALID_INPUT");
    const text = await request.text();
    if (Buffer.byteLength(text, "utf8") > 2048) throw new StaffAuthError("入力が長すぎます。", 413, "INVALID_INPUT");
    let body: unknown;
    try { body = JSON.parse(text); } catch { throw new StaffAuthError("入力を読み取れません。", 400, "INVALID_INPUT"); }
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new StaffAuthError("入力を確認できません。", 400, "INVALID_INPUT");
    await enforceLimit(request, "bingo-login");
    // The local DB fallback is only for isolated development. Hosted requests are
    // counted before any DB access and one attacker's IP cannot lock out all administrators.
    if (process.env.VERCEL !== "1" && process.env.BINGO_RATE_LIMIT_MODE !== "vercel") await consumeLoginAttempt(getDb());
    const password = (body as { password?: unknown }).password;
    const config = await loadEffectiveStaffConfig(getDb(), bootstrap);
    if (!await verifyAdminPassword(password, config)) throw new StaffAuthError("パスワードをご確認ください。", 401, "STAFF_LOGIN_FAILED");
    const session = createStaffToken(config);
    const response = json({ authenticated: true, configured: true, admin: true, adminFresh: true, expiresAt: session.expiresAt }, 200, { "Set-Cookie": staffCookie(session.token) });
    // Password recovery can re-enter after a lost/expired/revoked registration.
    if ((request.headers.get("cookie") || "").includes(DEVICE_COOKIE + "=") && !await readAccess(getDb(), request, bootstrap)) response.headers.append("Set-Cookie", deviceCookie(""));
    return response;
  } catch (error) { return failure(error); }
}

export async function DELETE(request: Request) {
  try {
    requireSameOrigin(request);
    return json({ authenticated: false, admin: false, adminFresh: false }, 200, { "Set-Cookie": staffCookie("", 0) });
  } catch (error) { return failure(error); }
}
