"use client";

import type { ScreenWakeLockStatus } from "../lib/screen-wake-lock";

export function screenWakeCopy(status: ScreenWakeLockStatus, enabled: boolean) {
  if (!enabled) return { label: "オフです", help: "端末の自動ロック設定に従います。", tone: "quiet", retry: false };
  switch (status) {
    case "active": return { label: "有効です", help: "表示中の自動消灯を防ぎます。", tone: "ok", retry: false };
    case "requesting": return { label: "有効にしています", help: "画面を開いたままお待ちください。", tone: "quiet", retry: false };
    case "unsupported": return { label: "非対応です", help: "端末の自動ロックを確認してください。", tone: "quiet", retry: false };
    case "released": return { label: "解除されています", help: "再試行か、自動ロック設定を確認してください。", tone: "warn", retry: true };
    case "unavailable": return { label: "利用できません", help: "再試行か、自動ロック設定を確認してください。", tone: "warn", retry: true };
    default: return { label: "待機中です", help: "受付中・抽選中に自動消灯を防ぎます。", tone: "quiet", retry: false };
  }
}

export default function ScreenWakeSettings({ enabled, onEnabledChange, status, onRetry }: {
  enabled: boolean; onEnabledChange: (enabled: boolean) => void; status: ScreenWakeLockStatus; onRetry: () => void;
}) {
  const copy = screenWakeCopy(status, enabled);
  return <section className="screen-wake-settings" aria-label="この端末の画面">
    <h3>この端末の画面</h3>
    <label className="screen-wake-toggle"><span>画面の自動消灯を防ぐ</span><input type="checkbox" checked={enabled} onChange={event => onEnabledChange(event.target.checked)}/></label>
    <div className="screen-wake-row"><div><p className="screen-wake-status" data-tone={copy.tone} role="status"><i aria-hidden="true"/>{copy.label}</p><p className="screen-wake-help">{copy.help}</p></div><button className="button secondary screen-wake-retry" style={{ visibility: copy.retry ? "visible" : "hidden" }} disabled={!copy.retry} onClick={onRetry}>再試行</button></div>
    <p className="screen-wake-footnote">このブラウザーだけの設定です。</p>
  </section>;
}
