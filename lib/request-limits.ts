import { createHash } from "node:crypto";
import { checkRateLimit } from "@vercel/firewall";
import { ipAddress } from "@vercel/functions";
import { StaffAuthError } from "./staff-auth.ts";

type LimitId = "bingo-login" | "bingo-lookup" | "bingo-join-ip" | "bingo-join-actor" | "bingo-create";
type Checker = (id: string, options: { request: Request; rateLimitKey: string; timeout: number }) => Promise<{ rateLimited: boolean; error?: string }>;
const windows: Record<LimitId, number> = {
  "bingo-login": 600, "bingo-lookup": 60, "bingo-join-ip": 60,
  "bingo-join-actor": 60, "bingo-create": 600,
};

/** Vercel supplies the IP; never use a caller-supplied rate-limit key. */
export function networkKey(request: Request) {
  return "ip:" + createHash("sha256").update(ipAddress(request) || "unknown").digest("hex");
}

export async function enforceLimit(
  request: Request, id: LimitId, key = networkKey(request),
  checker: Checker = checkRateLimit, env: Record<string, string | undefined> = process.env,
) {
  // Local unit/acceptance tests have no Vercel firewall. Hosted instances fail closed.
  if (env.VERCEL !== "1" && env.BINGO_RATE_LIMIT_MODE !== "vercel") return;
  if (env.BINGO_RATE_LIMIT_MODE !== "vercel") {
    throw new StaffAuthError("利用制限の設定を確認中です。少し待ってからお試しください。", 503, "RATE_LIMIT_UNAVAILABLE", 30);
  }
  try {
    const result = await checker(id, { request, rateLimitKey: key, timeout: 2000 });
    if (result.error === "not-found") throw new Error("Rate limit rule is missing");
    if (result.rateLimited) {
      throw new StaffAuthError("操作が続いています。少し待ってからお試しください。", 429, "RATE_LIMITED", windows[id]);
    }
  } catch (error) {
    if (error instanceof StaffAuthError) throw error;
    console.error("Bingo rate limit check failed", id, error instanceof Error ? error.name : "unknown");
    throw new StaffAuthError("通信を確認中です。少し待ってからお試しください。", 503, "RATE_LIMIT_UNAVAILABLE", 30);
  }
}
