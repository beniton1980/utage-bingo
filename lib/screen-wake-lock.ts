export type ScreenWakeLockStatus = "inactive" | "requesting" | "active" | "released" | "unsupported" | "unavailable";

export interface ScreenLock {
  readonly released: boolean;
  release(): Promise<void>;
  addEventListener(type: "release", listener: () => void): void;
  removeEventListener(type: "release", listener: () => void): void;
}

/** Lifecycle logic is independent of React so delayed browser responses are testable. */
export function createScreenWakeLock(options: {
  supported: () => boolean;
  request: () => Promise<ScreenLock>;
}) {
  let enabled = false;
  let visible = true;
  let generation = 0;
  let status: ScreenWakeLockStatus = "inactive";
  let current: ScreenLock | null = null;
  let releasedListener: (() => void) | null = null;
  const listeners = new Set<() => void>();
  const publish = (next: ScreenWakeLockStatus) => {
    if (next === status) return;
    status = next;
    for (const listener of listeners) listener();
  };
  const release = (lock: ScreenLock) => { void lock.release().catch(() => {}); };
  const clear = () => {
    generation++;
    if (current) {
      if (releasedListener) current.removeEventListener("release", releasedListener);
      release(current);
    }
    current = null;
    releasedListener = null;
  };
  const request = () => {
    if (!enabled || !visible || current || status === "requesting") return;
    if (!options.supported()) { publish("unsupported"); return; }
    const attempt = ++generation;
    publish("requesting");
    // Promise.resolve also catches browsers which throw synchronously.
    void Promise.resolve().then(options.request).then(lock => {
      if (generation !== attempt || !enabled || !visible) { release(lock); return; }
      if (lock.released) { publish("released"); return; }
      current = lock;
      releasedListener = () => {
        if (current !== lock) return;
        if (releasedListener) lock.removeEventListener("release", releasedListener);
        current = null;
        releasedListener = null;
        // A release is an observed state, not a reason to spin in a retry loop.
        publish(enabled && visible ? "released" : "inactive");
      };
      lock.addEventListener("release", releasedListener);
      publish("active");
    }).catch(() => {
      if (generation === attempt && enabled && visible) publish("unavailable");
    });
  };
  return {
    getSnapshot: () => status,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    setEnabled(next: boolean) {
      if (enabled === next) return;
      enabled = next;
      if (!next) { clear(); publish("inactive"); } else request();
    },
    setVisible(next: boolean) {
      if (visible === next) return;
      visible = next;
      if (!next) { clear(); publish("inactive"); } else request();
    },
    retry: request,
  };
}
