/** A successful read reconnects the screen, but never rearms continuous drawing. */
export function createControllerConnection() {
  let blocked = true;
  let healthy = true;
  let generation = 0;

  return {
    canHeartbeat: () => !blocked && healthy,
    getGeneration: () => generation,
    interrupt() { blocked = true; healthy = false; generation++; },
    reconnect() { healthy = false; },
    acceptResponse() { healthy = true; },
    confirmExplicitStart(startedGeneration: number, visibleAndOnline: boolean) {
      if (startedGeneration !== generation || !visibleAndOnline) return false;
      blocked = false;
      return true;
    },
  };
}

/** Safari can restore a preserved document; it must still require an explicit restart. */
export function subscribeControllerLifecycle(options: {
  window: EventTarget;
  document: EventTarget;
  isVisible: () => boolean;
  onInterrupt: () => void;
  onReconnect: () => void;
  onOffline: () => void;
}) {
  const resume = () => {
    if (options.isVisible()) options.onReconnect();
    else options.onInterrupt();
  };
  const offline = () => { options.onInterrupt(); options.onOffline(); };
  const pagehide = () => options.onInterrupt();
  const pageshow = (event: Event) => {
    if (!("persisted" in event) || !event.persisted) return;
    // Do not rely on a preceding visibilitychange/pagehide having been delivered.
    options.onInterrupt();
    if (options.isVisible()) options.onReconnect();
  };
  options.window.addEventListener("online", resume);
  options.window.addEventListener("offline", offline);
  options.window.addEventListener("pagehide", pagehide);
  options.window.addEventListener("pageshow", pageshow);
  options.document.addEventListener("visibilitychange", resume);
  return () => {
    options.window.removeEventListener("online", resume);
    options.window.removeEventListener("offline", offline);
    options.window.removeEventListener("pagehide", pagehide);
    options.window.removeEventListener("pageshow", pageshow);
    options.document.removeEventListener("visibilitychange", resume);
  };
}
