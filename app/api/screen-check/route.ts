import { getDb } from "../../../db/index";
import { requireAccess } from "../../../lib/device-auth.ts";
import { enforceLimit } from "../../../lib/request-limits.ts";
import { requireSameOrigin, StaffAuthError } from "../../../lib/staff-auth.ts";
import { parseScreenCheck } from "../../../lib/screen-check.ts";
import { parseScreenProbe } from "../../../lib/screen-probe.ts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const response = (status: number) => new Response(null, { status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    if (!request.headers.get("Content-Type")?.startsWith("application/json")) return response(415);
    if (Number(request.headers.get("Content-Length") || 0) > 4096) return response(413);
    const raw = await request.text();
    if (Buffer.byteLength(raw, "utf8") > 4096) return response(413);
    let value: unknown;
    try { value = JSON.parse(raw); } catch { return response(400); }
    const report = parseScreenCheck(value) ?? parseScreenProbe(value);
    if (!report) return response(400);
    await enforceLimit(request, "bingo-lookup");
    await requireAccess(getDb(), request);
    // Deliberately omit request headers, URL, access record and arbitrary strings.
    console.info("BINGO_SCREEN_CHECK " + JSON.stringify(report));
    return response(204);
  } catch (error) {
    return response(error instanceof StaffAuthError ? error.status : 503);
  }
}
