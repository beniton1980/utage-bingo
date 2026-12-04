import { SCREEN_CHECK_VERSION, parseScreenCheck, type ScreenCheck } from "./screen-check";

let lastAttempt = -Infinity;
type WebKitDocument = Document & {
  webkitFullscreenEnabled?: boolean; webkitFullscreenElement?: Element | null;
  permissionsPolicy?: { allowsFeature: (feature: string) => boolean };
  featurePolicy?: { allowsFeature: (feature: string) => boolean };
};
type WebKitElement = HTMLElement & { webkitRequestFullscreen?: unknown };
const number = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 32768 ? Math.round(value * 100) / 100 : null;
const boolean = (value: unknown) => typeof value === "boolean" ? value : null;

export function prepareScreenCheck(): ScreenCheck | null {
  // A failed diagnostic must never prevent a draw-screen control from working.
  try {
    if (performance.now() - lastAttempt < 60000) return null;
    lastAttempt = performance.now();
    const doc = document as WebKitDocument;
    const root = doc.documentElement as WebKitElement;
    const nav = navigator as Navigator & { standalone?: boolean };
    const mode = (["fullscreen", "standalone", "minimal-ui"] as const).find(value => matchMedia(`(display-mode: ${value})`).matches) ?? "browser";
    const ua = navigator.userAgent;
    const platform = /iPad/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1) ? "ipad"
      : /iPhone|iPod/.test(ua) ? "iphone" : /Android/.test(ua) ? "android" : /Windows|Macintosh|X11/.test(ua) ? "desktop" : "other";
    const style = getComputedStyle(doc.body);
    const probe = doc.createElement("div");
    probe.style.cssText = "position:fixed;visibility:hidden;pointer-events:none;width:0;height:0;padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)";
    let safeTop: number | null = null, safeBottom: number | null = null;
    try {
      doc.body.append(probe);
      const inset = getComputedStyle(probe);
      safeTop = number(parseFloat(inset.paddingTop)); safeBottom = number(parseFloat(inset.paddingBottom));
    } finally { probe.remove(); }
    const viewport = window.visualViewport;
    const policy = doc.permissionsPolicy ?? doc.featurePolicy;
    return {
      version: SCREEN_CHECK_VERSION, outcome: "unsupported", error: "none", mode, platform,
      standalone: nav.standalone === true, topLevel: window === window.top,
      standardMethod: typeof root.requestFullscreen === "function", webkitMethod: typeof root.webkitRequestFullscreen === "function",
      standardEnabled: boolean(doc.fullscreenEnabled), webkitEnabled: boolean(doc.webkitFullscreenEnabled),
      standardActive: !!doc.fullscreenElement, webkitActive: !!doc.webkitFullscreenElement,
      afterStandardActive: !!doc.fullscreenElement, afterWebkitActive: !!doc.webkitFullscreenElement,
      policyAllowsFullscreen: policy ? boolean(policy.allowsFeature("fullscreen")) : null,
      userActivation: boolean(nav.userActivation?.isActive),
      screenWidth: number(screen.width), screenHeight: number(screen.height),
      innerWidth: number(innerWidth), innerHeight: number(innerHeight), clientWidth: number(root.clientWidth), clientHeight: number(root.clientHeight),
      visualWidth: number(viewport?.width), visualHeight: number(viewport?.height), visualOffsetTop: number(viewport?.offsetTop), visualScale: number(viewport?.scale),
      pixelRatio: number(devicePixelRatio), bodyPaddingTop: number(parseFloat(style.paddingTop)), bodyPaddingBottom: number(parseFloat(style.paddingBottom)), safeTop, safeBottom,
    };
  } catch { return null; }
}

export function reportScreenCheck(before: ScreenCheck | null, outcome: ScreenCheck["outcome"], error: ScreenCheck["error"] = "none") {
  if (!before) return;
  try {
    const doc = document as WebKitDocument;
    const report = parseScreenCheck({ ...before, outcome, error, afterStandardActive: !!doc.fullscreenElement, afterWebkitActive: !!doc.webkitFullscreenElement });
    if (!report) return;
    // Authenticated, same-origin endpoint. No automatic retry or background collection.
    void fetch("/api/screen-check", {
      method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(report), keepalive: true, signal: AbortSignal.timeout(5000),
    }).catch(() => {});
  } catch { /* Diagnostics never change the screen or game operation. */ }
}
