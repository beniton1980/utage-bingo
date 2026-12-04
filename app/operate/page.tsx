"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { CalendarPlus, Monitor, Plus, RefreshCw } from "lucide-react";
import { describeDeviceCheck, fetchStaffStatus, logoutStaff, type StaffStatus } from "../staff-login";
import StaffNavigation from "../staff-navigation";

type GameSummary = { code: string; title: string; status: string; round: number };
export default function OperatePage() {
  const [status, setStatus] = useState<StaffStatus | null>(null);
  const [games, setGames] = useState<GameSummary[]>([]);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const refresh = useCallback(async (signal?: AbortSignal) => {
    const current = await fetchStaffStatus(signal);
    if (signal?.aborted) return;
    setStatus(current);
    if (!current.authenticated) { setGames([]); return; }
    const response = await fetch("/api/devices?view=games", { cache: "no-store", credentials: "same-origin", signal });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "イベントを読み込めませんでした。");
    if (!signal?.aborted) setGames(result.games);
  }, []);
  useEffect(() => {
    const abort = new AbortController();
    // refresh only updates state after the remote authentication request resolves.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh(abort.signal).catch(cause => { if (!abort.signal.aborted) setError(cause.message); });
    return () => abort.abort();
  }, [refresh]);
  async function perform(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError("");
    try { await task(); } catch (cause) { setError(cause instanceof Error ? cause.message : "接続を確認してください。"); }
    finally { setBusy(false); }
  }
  const access = status?.access;
  const createLink = access?.kind !== "event" ? <Link prefetch={false} className={`button ${games.length ? "secondary" : "primary"}`} href="/?create=1"><Plus size={19} aria-hidden="true"/>新しいイベントを作る</Link> : null;
  return <div className="staff-workspace"><StaffNavigation current="operate"/><main className="staff-overview">
    <div className="staff-page-title staff-overview-title"><div><h1>ゲーム操作</h1><p>イベントを作成し、抽選・司会を進めます。</p></div>
      {status?.authenticated ? <span className="staff-access-badge"><span className="staff-access-dot" aria-hidden="true"/>{access?.kind === "admin" ? "管理者としてログイン中" : `${access?.name} · 登録済み`}</span> : null}
    </div>
    {error ? <p className="staff-overview-error warning-text" role="alert">{error}<button className="text-button" disabled={busy} onClick={() => void perform(() => refresh())}>再確認</button></p> : null}
    {!status ? <p role="status">端末の登録を確認しています…</p> : !status.authenticated ? <section className="staff-card"><h2>この端末を登録してください</h2><p>管理者から端末登録用QRを受け取り、この端末で読み取ってください。</p><p className="fine">管理者の方は、管理者設定からログインできます。</p>{status.deviceCheck ? <p className="fine device-check-result">確認結果：{describeDeviceCheck(status.deviceCheck)}<br/>（確認コード {status.deviceCheck.reason}-{status.deviceCheck.cookieCount}）</p> : null}</section> : <>
      <section className="staff-card operate-events"><div className="section-heading"><h2>開催中のイベント</h2><button className="text-button" disabled={busy} onClick={() => void perform(() => refresh())}><RefreshCw size={16} aria-hidden="true"/>更新</button></div>
        {games.length ? <><div className="staff-game-list">{games.map(game => <Link prefetch={false} key={game.code} href={`/?room=${game.code}&role=host`}><div><b>{game.title}</b><span>{game.code} · 第{game.round || 1}ゲーム · {game.status === "lobby" ? "参加受付中" : game.status === "playing" ? "進行中" : "この回は終了"}</span></div><span>ゲームを開く →</span></Link>)}</div>{createLink}</> : <div className="staff-empty-events"><span className="staff-empty-icon"><CalendarPlus size={24} aria-hidden="true"/></span><p>開催中のイベントはありません。</p>{createLink}</div>}
      </section>
      <p className="fine">1台で「抽選」と「司会」を切り替えられます。複数端末で開く場合は、抽選を担当する端末を選んでください。</p>
      <details className="staff-device-details"><summary>この端末について</summary>
      <p><Monitor size={18} aria-hidden="true"/><span>{access?.name || "管理者の端末"}<small>{access?.kind === "company" ? "社内端末 · 日数制限なし" : access?.kind === "event" ? "このイベントが終了するまで利用できます" : "管理者としてログイン中"}</small></span></p>
      <button className="text-button" disabled={busy} onClick={() => {
        if (access?.kind === "admin") { void perform(async () => { await logoutStaff(); await refresh(); }); return; }
        if (!window.confirm("この端末の登録を解除します。再利用には管理者による再登録が必要です。")) return;
        void perform(async () => { const response = await fetch("/api/devices", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "forget" }) }); if (!response.ok) throw new Error("登録を解除できませんでした。"); await refresh(); });
      }}>{access?.kind === "admin" ? "管理者ログアウト" : "この端末の登録を解除"}</button>
      </details>
    </>}
  </main></div>;
}
