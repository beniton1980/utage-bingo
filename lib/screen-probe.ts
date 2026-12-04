// A separate page without game scripts compares browser capabilities.
// Keep the existing 1.7.7 payload valid for already-open game screens.
export const SCREEN_PROBE_VERSION = "1.7.8-probe";
const enums = {
  version: [SCREEN_PROBE_VERSION],
  outcome: ["unsupported", "entered", "rejected", "no-change"],
  method: ["none", "standard", "webkit", "legacy"],
  target: ["none", "root", "body"],
  error: ["none", "NotAllowedError", "SecurityError", "TypeError", "AbortError", "other"],
  mode: ["browser", "standalone", "fullscreen", "minimal-ui"],
  browser: ["safari", "chrome", "firefox", "edge", "other"],
  uaFamily: ["ipad", "iphone", "mac", "other"],
} as const;
const flags = [
  "earlyStandard", "earlyWebkit", "earlyLegacy", "rootStandard", "rootWebkit", "rootLegacy",
  "bodyStandard", "bodyWebkit", "bodyLegacy", "prototypeStandard", "prototypeWebkit", "prototypeLegacy",
  "freshStandard", "freshWebkit", "freshLegacy", "standardActive", "webkitActive", "legacyActive",
  "standalone", "topLevel", "secureContext", "changeEvent", "errorEvent",
] as const;
const nullableFlags = ["standardEnabled", "webkitEnabled", "userActivation"] as const;
const numbers = [
  "browserMajor", "touchPoints", "screenWidth", "screenHeight", "beforeWidth", "beforeHeight",
  "afterWidth", "afterHeight", "visualWidth", "visualHeight", "visualOffsetTop", "visualScale", "pixelRatio",
] as const;

export function parseScreenProbe(value: unknown): Record<string, string | boolean | number | null> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  const keys = [...Object.keys(enums), ...flags, ...nullableFlags, ...numbers];
  if (Object.keys(input).length !== keys.length || Object.keys(input).some(key => !keys.includes(key))) return null;
  for (const [key, allowed] of Object.entries(enums)) if (!(allowed as readonly unknown[]).includes(input[key])) return null;
  if (flags.some(key => typeof input[key] !== "boolean")) return null;
  if (nullableFlags.some(key => input[key] !== null && typeof input[key] !== "boolean")) return null;
  if (numbers.some(key => input[key] !== null && (typeof input[key] !== "number" || !Number.isFinite(input[key]) || (input[key] as number) < 0 || (input[key] as number) > 32768))) return null;
  return Object.fromEntries(keys.map(key => [key, input[key]])) as Record<string, string | boolean | number | null>;
}
