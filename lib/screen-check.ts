// Temporary, bounded diagnostics for the unresolved iPad fullscreen report.
// Only fixed enums, booleans and dimensions cross this boundary. Never accept
// URLs, cookies, game/device names, user-agent text or arbitrary error messages.
export const SCREEN_CHECK_VERSION = "1.7.7";
const outcomes = ["unsupported", "requested", "rejected"] as const;
const errors = ["none", "NotAllowedError", "SecurityError", "TypeError", "AbortError", "other"] as const;
const modes = ["browser", "standalone", "fullscreen", "minimal-ui"] as const;
const platforms = ["ipad", "iphone", "android", "desktop", "other"] as const;
const booleans = ["standalone", "topLevel", "standardMethod", "webkitMethod", "standardActive", "webkitActive", "afterStandardActive", "afterWebkitActive"] as const;
const optionalBooleans = ["standardEnabled", "webkitEnabled", "policyAllowsFullscreen", "userActivation"] as const;
const dimensions = ["screenWidth", "screenHeight", "innerWidth", "innerHeight", "clientWidth", "clientHeight", "visualWidth", "visualHeight", "visualOffsetTop", "visualScale", "pixelRatio", "bodyPaddingTop", "bodyPaddingBottom", "safeTop", "safeBottom"] as const;

export type ScreenCheck = {
  version: typeof SCREEN_CHECK_VERSION;
  outcome: typeof outcomes[number]; error: typeof errors[number];
  mode: typeof modes[number]; platform: typeof platforms[number];
} & Record<typeof booleans[number], boolean>
  & Record<typeof optionalBooleans[number], boolean | null>
  & Record<typeof dimensions[number], number | null>;

export function parseScreenCheck(value: unknown): ScreenCheck | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  const keys = ["version", "outcome", "error", "mode", "platform", ...booleans, ...optionalBooleans, ...dimensions];
  if (Object.keys(input).length !== keys.length || Object.keys(input).some(key => !keys.includes(key))) return null;
  if (input.version !== SCREEN_CHECK_VERSION || !outcomes.some(v => v === input.outcome) || !errors.some(v => v === input.error) || !modes.some(v => v === input.mode) || !platforms.some(v => v === input.platform)) return null;
  if (booleans.some(key => typeof input[key] !== "boolean")) return null;
  if (optionalBooleans.some(key => input[key] !== null && typeof input[key] !== "boolean")) return null;
  if (dimensions.some(key => input[key] !== null && (typeof input[key] !== "number" || !Number.isFinite(input[key]) || (input[key] as number) < 0 || (input[key] as number) > 32768))) return null;
  // Rebuild the allowlist; no caller-supplied fields can reach a log record.
  return Object.fromEntries(keys.map(key => [key, input[key]])) as ScreenCheck;
}

export function screenCheckError(error: unknown): ScreenCheck["error"] {
  const name = error instanceof Error ? error.name : "other";
  return errors.find(value => value !== "none" && value === name) ?? "other";
}
