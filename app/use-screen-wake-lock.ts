"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { createScreenWakeLock, type ScreenWakeLockStatus } from "../lib/screen-wake-lock";

const serverSnapshot = (): ScreenWakeLockStatus => "inactive";

export function useScreenWakeLock(enabled: boolean) {
  const [lock] = useState(() => createScreenWakeLock({
    supported: () => typeof navigator !== "undefined" && "wakeLock" in navigator,
    request: () => navigator.wakeLock.request("screen"),
  }));
  const status = useSyncExternalStore(lock.subscribe, lock.getSnapshot, serverSnapshot);

  useEffect(() => {
    const updateVisibility = () => lock.setVisible(document.visibilityState === "visible");
    updateVisibility();
    lock.setEnabled(enabled);
    document.addEventListener("visibilitychange", updateVisibility);
    return () => {
      document.removeEventListener("visibilitychange", updateVisibility);
      lock.setEnabled(false);
    };
  }, [enabled, lock]);

  return { status, retry: lock.retry };
}
