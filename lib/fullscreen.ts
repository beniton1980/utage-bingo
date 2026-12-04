// Home Screen display and the Fullscreen API are separate browser capabilities.
export type FullscreenMode = "pending" | "fullscreen" | "available" | "app" | "unavailable";

type FullscreenDocument = {
  documentElement: {
    requestFullscreen?: () => Promise<void>;
    webkitRequestFullscreen?: () => Promise<void> | void;
  };
  fullscreenElement?: unknown;
  fullscreenEnabled?: boolean;
  exitFullscreen?: () => Promise<void>;
  webkitFullscreenElement?: unknown;
  webkitFullscreenEnabled?: boolean;
  webkitExitFullscreen?: () => Promise<void> | void;
};

export function isHomeScreenApp(context: {
  navigator: { standalone?: boolean };
  matchMedia: (query: string) => { matches: boolean };
}) {
  return context.navigator.standalone === true ||
    context.matchMedia("(display-mode: standalone)").matches ||
    context.matchMedia("(display-mode: fullscreen)").matches;
}

function requestMethod(doc: FullscreenDocument) {
  if (doc.fullscreenEnabled !== false && typeof doc.documentElement.requestFullscreen === "function") return doc.documentElement.requestFullscreen;
  if (doc.webkitFullscreenEnabled !== false && typeof doc.documentElement.webkitRequestFullscreen === "function") return doc.documentElement.webkitRequestFullscreen;
  return undefined;
}

export function getFullscreenMode(doc: FullscreenDocument, homeScreen: boolean): FullscreenMode {
  if (doc.fullscreenElement || doc.webkitFullscreenElement) return "fullscreen";
  if (requestMethod(doc)) return "available";
  return homeScreen ? "app" : "unavailable";
}

export async function toggleFullscreen(doc: FullscreenDocument): Promise<"requested" | "unsupported"> {
  if (doc.fullscreenElement || doc.webkitFullscreenElement) {
    const exit = doc.fullscreenElement ? doc.exitFullscreen : doc.webkitExitFullscreen;
    if (!exit) return "unsupported";
    await exit.call(doc);
  } else {
    const request = requestMethod(doc);
    if (!request) return "unsupported";
    // Invoke directly within the click handler, before the first await.
    await request.call(doc.documentElement);
  }
  // Only fullscreenchange / the document state can confirm success.
  return "requested";
}

export function fullscreenHelp(homeScreen: boolean, failed = false) {
  if (homeScreen) return failed
    ? "ホーム画面アプリで開いています。全画面への切り替えは許可されませんでした。時刻・電池などの表示は端末側で管理されています。"
    : "ホーム画面アプリで開いています。この環境では、時刻・電池などの表示をボタンで隠すことはできません。";
  if (failed) return "全画面に切り替えられませんでした。ブラウザや端末の制限で利用できない場合があります。";
  return "このブラウザでは全画面ボタンを利用できません。iPadではSafariの共有メニューから「ホーム画面に追加」すると、アドレスバーのない表示で使えます。時刻・電池などは残る場合があります。";
}
