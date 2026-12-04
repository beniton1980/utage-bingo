"use client";

import type { GameView } from "../lib/bingo-engine";
import type { ScreenWakeLockStatus } from "../lib/screen-wake-lock";
import { screenWakeCopy } from "./screen-wake-settings";

export default function StartPreflight({ game, music, effects, wakeEnabled, wakeStatus, onWakeRetry, onSoundSettings, onStart, disabled }: {
  game: GameView; music: boolean; effects: boolean; wakeEnabled: boolean; wakeStatus: ScreenWakeLockStatus;
  onWakeRetry: () => void; onSoundSettings: () => void; onStart: () => void; disabled: boolean;
}) {
  const wake = screenWakeCopy(wakeStatus, wakeEnabled);
  const soundHere = game.audioSource === "host" && (!game.controller || game.controller.isCurrent);
  return <>
    <h2 id="dialog-title">開始前の確認</h2>
    <p className="start-preflight-intro">準備ができたら、受付を閉じて始めます。</p>
    <div className="start-summary">
      <div className="start-summary-row"><span className="start-summary-label">参加人数</span><div className="start-summary-value"><strong>スマホ {game.counts.digital}人・紙 {game.counts.paper}人</strong><small>市販の紙カードは人数に含みません</small></div><span/></div>
      <div className="start-summary-row"><span className="start-summary-label">会場の音</span><div className="start-summary-value"><strong>{soundHere ? `BGM ${music ? "オン" : "オフ"}・効果音 ${effects ? "オン" : "オフ"}` : "再生元の端末で確認"}</strong><small>再生元：{game.audioSource === "display" ? "別の表示端末" : "抽選担当の端末"}</small></div><button className="text-button start-setting-link" onClick={onSoundSettings} disabled={disabled}>音を調整</button></div>
      <div className="start-summary-row"><span className="start-summary-label">連続抽選</span><div className="start-summary-value"><strong>{game.continuousIntervalMs / 1000}秒間隔</strong><small>{game.autoStopOnBingo ? "ビンゴが出たら自動で停止" : "司会がストップして停止"}</small></div><span/></div>
      <div className="start-summary-row"><span className="start-summary-label">画面消灯防止</span><div className="start-summary-value"><strong className="screen-wake-status" data-tone={wake.tone} role="status"><i aria-hidden="true"/>{wake.label}</strong><small className="start-wake-help">{wake.help}</small></div><button className="button secondary start-wake-retry" style={{ visibility: wake.retry ? "visible" : "hidden" }} disabled={!wake.retry || disabled} onClick={onWakeRetry}>再試行</button></div>
    </div>
    <p className={"start-paper-note " + (game.counts.reserved ? "warning-text" : "")} role="status">{game.counts.reserved ? `未配布のアプリ発行紙カード${game.counts.reserved}枚は無効になります。` : ""}</p>
    <p className="start-preflight-note"><b>開始後の新規参加は、次のゲームからです。</b><br/>同着時の決め方と、紙カードの当選の伝え方を<br/>会場で案内してから始めてください。</p>
    <button className="button primary wide start-preflight-submit" disabled={disabled} onClick={onStart}>受付を閉じて、はじめる</button>
  </>;
}
