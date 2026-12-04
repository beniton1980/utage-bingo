import { getDb } from "../../../db/index";
import { createGame, commandGame, pollGame, cleanup } from "../../../lib/bingo-store.ts";
import { GameError, hashToken, validTabId } from "../../../lib/bingo-engine.ts";
import { StaffAuthError, requireSameOrigin, readStaffSession } from "../../../lib/staff-auth.ts";
import { loadEffectiveStaffConfig } from "../../../lib/admin-auth.ts";
import { readAccess, requireAccess, hostActor, requireGameAccess, type StaffAccess } from "../../../lib/device-auth.ts";
import { enforceLimit } from "../../../lib/request-limits.ts";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
let lastCleanup = 0;
function json(value: unknown, status = 200) { return Response.json(value, { status, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" } }); }
function controllerRequest(request: Request) {
  const tabId = request.headers.get("X-Bingo-Tab") ?? undefined;
  const heartbeat = request.headers.get("X-Bingo-Heartbeat");
  const runId = request.headers.get("X-Bingo-Run") ?? undefined;
  if (tabId !== undefined && !validTabId(tabId)) throw new GameError("操作する画面を開き直してください。");
  if (heartbeat === null && runId === undefined) return { tabId };
  if (request.method !== "GET" || heartbeat !== "1" || !validTabId(tabId) || !validTabId(runId)) throw new GameError("抽選担当の接続情報を確認できません。");
  const origin = request.headers.get("Origin"), declaredOrigin = request.headers.get("X-Bingo-Origin");
  if (origin && declaredOrigin && origin !== declaredOrigin) throw new StaffAuthError("この画面から操作をやり直してください。", 403, "ORIGIN_REJECTED");
  if (origin) requireSameOrigin(request);
  else {
    // Browsers normally omit Origin for same-origin GET. A custom header makes
    // heartbeat intent explicit; cross-origin requests still fail preflight and
    // the same exact-origin / Sec-Fetch-Site checks used for commands.
    const headers = new Headers(request.headers);
    if (declaredOrigin) headers.set("Origin", declaredOrigin);
    requireSameOrigin(new Request(request.url, { headers }));
  }
  return { tabId, runId };
}
async function handle(request: Request) {
  try {
    if (!process.env.DATABASE_URL) throw new GameError("準備中です。少し待ってから開き直してください。", 503);
    const url = new URL(request.url);
    const controller = controllerRequest(request);
    const rawToken = request.headers.get("Authorization")?.replace(/^Bearer /, "") || "";
    if (rawToken && !/^[a-zA-Z0-9_-]{43,100}$/.test(rawToken)) throw new GameError("復帰情報を確認できません。", 401);
    let actor = rawToken ? await hashToken(rawToken) : "";
    if (request.method === "GET") {
      const code = url.searchParams.get("code") || "";
      if (!/^[A-Z2-9]{6}$/.test(code)) throw new GameError("6文字の参加コードを入力してください。");
      if (controller.runId && url.searchParams.get("role") !== "host") throw new StaffAuthError("抽選担当の画面から操作してください。", 403, "STAFF_AUTH_REQUIRED");
      await enforceLimit(request, "bingo-lookup");
      const db = getDb();
      const access = await readAccess(db, request);
      if (url.searchParams.get("role") === "host") {
        if (!access) throw new StaffAuthError("端末を登録するか、管理者としてログインしてください。", 401, "STAFF_AUTH_REQUIRED");
        actor = await hostActor(db, code, access);
      }
      const update = await pollGame(db, code, actor, url.searchParams.get("sinceVersion"), url.searchParams.get("sinceRole"), !!access && (access.kind !== "event" || access.gameCode === code), access?.id, controller.tabId, controller.runId);
      return update ? json(update) : new Response(null, { status: 204, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
    }
    if (request.headers.get("Origin")) requireSameOrigin(request);
    if (!request.headers.get("Content-Type")?.startsWith("application/json")) throw new GameError("送信形式を確認できません。", 415);
    if (Number(request.headers.get("Content-Length") || 0) > 132 * 1024) throw new GameError("入力が長すぎます。", 413);
    const text = await request.text(); if (Buffer.byteLength(text, "utf8") > 132 * 1024) throw new GameError("入力が長すぎます。", 413);
    let body; try { body = JSON.parse(text); } catch { throw new GameError("入力を読み取れません。"); }
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new GameError("入力を確認できません。");
    const commands = ["create", "join", "paper", "paper-status", "start", "set-draw-mode", "set-continuous-interval", "set-bingo-auto-stop", "set-card-open", "start-continuous", "stop-continuous", "set-audio-source", "draw", "hold", "stop", "confirm", "paper-celebrate", "present-winners", "end", "next-round", "close-event", "take-control"];
    if (typeof body.type !== "string" || !commands.includes(body.type)) throw new GameError("操作を確認できません。");
    const db = getDb();
    let access: StaffAccess | null = null;
    if (body.type !== "join") { requireSameOrigin(request); access = await requireAccess(db, request); }
    if (body.type !== "create" && !/^[A-Z2-9]{6}$/.test(body.code || "")) throw new GameError("参加コードをご確認ください。");
    if (body.type === "join") {
      await enforceLimit(request, "bingo-join-ip");
      await enforceLimit(request, "bingo-join-actor", "actor:" + actor);
    } else if (body.type === "create") {
      if (access?.kind === "event") throw new StaffAuthError("この端末は登録したイベントだけで利用できます。", 403, "DEVICE_SCOPE_REJECTED");
      await enforceLimit(request, "bingo-create", "staff-create");
    }
    if (access && body.type !== "create") {
      requireGameAccess(access, body.code);
      // The new host UI uses cookie authorization; old recovery links keep working.
      if (request.headers.get("X-Bingo-Role") === "host") actor = await hostActor(db, body.code, access);
    }
    if (!actor) throw new GameError("操作用の情報がありません。画面を開き直してください。", 401);
    // Maintenance follows validated/authorized writes, so malformed traffic cannot wake the DB.
    if (Date.now() - lastCleanup > 60_000) { lastCleanup = Date.now(); await cleanup(db); }
    if (body.type === "create") return json(await createGame(db, actor, String(body.title || "")));
    if (!/^[A-Z2-9]{6}$/.test(body.code || "")) throw new GameError("参加コードをご確認ください。");
    // A valid registered device may also have an administrator session. Check it
    // only after requireAccess, so a revoked device cannot fall back to that cookie.
    const adminEnd = !!access && ["end", "close-event"].includes(body.type) && (access.kind === "admin" || !!readStaffSession(request, await loadEffectiveStaffConfig(db)));
    return json(await commandGame(db, body.code, actor, body, access ? { id: access.id, name: access.name, tabId: controller.tabId, isAdmin: adminEnd } : undefined));
  } catch (error) {
    if (error instanceof StaffAuthError) {
      const response = json({ error: error.message, code: error.code }, error.status);
      if (error.retryAfter) response.headers.set("Retry-After", String(error.retryAfter));
      return response;
    }
    if (error instanceof GameError) return json({ error: error.message, ...(error.status === 401 && error.message === "幹事としてログインしてください。" ? { code: "STAFF_AUTH_REQUIRED" } : {}) }, error.status);
    console.error("Bingo request failed", error instanceof Error ? error.name : "unknown");
    return json({ error: "接続を確認できませんでした。保存済みの結果を確認してから再試行します。" }, 503);
  }
}
export const GET = handle;
export const POST = handle;
