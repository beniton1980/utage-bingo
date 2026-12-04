"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { Info, Maximize2, Minimize2, X } from "lucide-react";
import { fullscreenHelp, getFullscreenMode, isHomeScreenApp, toggleFullscreen, type FullscreenMode } from "../lib/fullscreen";
import { prepareScreenCheck, reportScreenCheck } from "../lib/screen-check-client";
import { screenCheckError } from "../lib/screen-check";

function homeScreen() {
  return isHomeScreenApp({
    navigator: navigator as Navigator & { standalone?: boolean },
    matchMedia: query => window.matchMedia(query),
  });
}

function subscribe(onChange: () => void) {
  const queries = ["(display-mode: standalone)", "(display-mode: fullscreen)"].map(query => window.matchMedia(query));
  document.addEventListener("fullscreenchange", onChange);
  document.addEventListener("webkitfullscreenchange", onChange);
  for (const query of queries) query.addEventListener("change", onChange);
  return () => {
    document.removeEventListener("fullscreenchange", onChange);
    document.removeEventListener("webkitfullscreenchange", onChange);
    for (const query of queries) query.removeEventListener("change", onChange);
  };
}
const snapshot = () => getFullscreenMode(document, homeScreen());
const serverSnapshot = (): FullscreenMode => "pending";

export default function FullscreenControl({ iconOnly = false }: { iconOnly?: boolean }) {
  const mode = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  const [message, setMessage] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  const full = mode === "fullscreen";
  const info = mode === "app" || mode === "unavailable";
  const label = full ? "全画面を解除" : info ? "画面表示について" : "全画面にする";

  useEffect(() => {
    // Older WebKit reports rejection by event instead of a rejected promise.
    const failed = () => setMessage(fullscreenHelp(homeScreen(), true));
    document.addEventListener("fullscreenerror", failed);
    document.addEventListener("webkitfullscreenerror", failed);
    return () => {
      document.removeEventListener("fullscreenerror", failed);
      document.removeEventListener("webkitfullscreenerror", failed);
    };
  }, []);

  function dismiss() { setMessage(""); trigger.current?.focus(); }
  async function activate() {
    const diagnostic = prepareScreenCheck();
    setMessage("");
    try {
      const result = await toggleFullscreen(document);
      reportScreenCheck(diagnostic, result);
      if (result === "unsupported") setMessage(fullscreenHelp(homeScreen()));
    } catch (error) {
      reportScreenCheck(diagnostic, "rejected", screenCheckError(error));
      setMessage(fullscreenHelp(homeScreen(), true));
    }
  }

  return <div className={"screen-control " + (iconOnly ? "screen-control-header" : "screen-control-footer")} onKeyDown={event => {
    if (event.key === "Escape" && message) { event.stopPropagation(); dismiss(); }
  }}>
    <button ref={trigger} type="button" className={iconOnly ? "venue-fullscreen" : undefined} aria-label={label} title={label} disabled={mode === "pending"} aria-expanded={message ? true : undefined} aria-controls={message ? id : undefined} onClick={() => void activate()}>
      {full ? <Minimize2 size={20}/> : info ? <Info size={20}/> : <Maximize2 size={20}/>}{!iconOnly ? label : null}
    </button>
    {message ? <div className="screen-control-help" id={id}>
      <p role="status">{message}</p><button type="button" aria-label="画面表示の案内を閉じる" onClick={dismiss}><X size={18}/></button>
    </div> : null}
  </div>;
}
