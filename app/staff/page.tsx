"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { CircleCheck, Copy, LockKeyhole, Plus, RefreshCw, ShieldCheck, X } from "lucide-react";
import Link from "next/link";
import { StaffLogin, fetchStaffStatus, logoutStaff, type StaffStatus } from "../staff-login";
import StaffNavigation from "../staff-navigation";

type GameSummary = { code: string; title: string; status: string; round: number };
type Device = { id: string; name: string; kind: string; gameCode: string | null; expiresAt: number | null; lastSeenAt: number; active: boolean };
type Invite = { token: string; expiresAt: number; kind: string; gameCode: string | null };
const date = (value: number) => new Date(Number(value)).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

async function deviceApi(path: string, body?: object, signal?: AbortSignal) {
  const response = await fetch("/api/devices" + path, { cache: "no-store", credentials: "same-origin", signal, ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error || "通信を確認してください。"), { code: result.code });
  return result;
}

function AdminModal({ label, onClose, busy = false, children, className = "" }: { label: string; onClose: () => void; busy?: boolean; children: ReactNode; className?: string }) {
  const panel = useRef<HTMLElement>(null);
  const close = useRef(onClose);
  const blocked = useRef(busy);
  useEffect(() => { close.current = onClose; blocked.current = busy; }, [onClose, busy]);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const elements = () => [...(panel.current?.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), select:not(:disabled), a[href], [tabindex='0']") || [])];
    panel.current?.querySelector<HTMLInputElement>("input:not([type='checkbox']):not([readonly]):not(:disabled)")?.focus({ preventScroll: true });
    if (!panel.current?.contains(document.activeElement)) panel.current?.focus({ preventScroll: true });
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !blocked.current) close.current();
      if (event.key === "Tab") {
        const items = elements(), first = items[0], last = items.at(-1);
        if (!items.length) { event.preventDefault(); panel.current?.focus(); }
        else if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && (document.activeElement === last || document.activeElement === panel.current)) { event.preventDefault(); first?.focus(); }
      }
    };
    const oldOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("keydown", key); document.body.style.overflow = oldOverflow; previous?.focus({ preventScroll: true }); };
  }, []);
  return <div className="device-invite-backdrop" onClick={() => { if (!busy) onClose(); }}>
    <section ref={panel} className={`admin-modal ${className}`} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} onClick={event => event.stopPropagation()}>
      <button className="icon-button admin-modal-close" onClick={onClose} disabled={busy} aria-label={`${label}を閉じる`}><X size={20}/></button>
      {children}
    </section>
  </div>;
}

function InviteCard({ invite, onClose }: { invite: Invite; onClose: () => void }) {
  const [qr, setQr] = useState(""), [copied, setCopied] = useState(false), [expired, setExpired] = useState(false), [copyError, setCopyError] = useState("");
  const url = typeof window === "undefined" ? "" : window.location.origin + "/register#invite=" + invite.token;
  useEffect(() => {
    let live = true;
    import("qrcode").then(m => m.toDataURL(url, { width: 252, margin: 2, color: { dark: "#173f35", light: "#ffffff" } })).then(value => { if (live) setQr(value); }).catch(() => {});
    const timer = setTimeout(() => setExpired(true), Math.max(0, invite.expiresAt - Date.now()));
    return () => { live = false; clearTimeout(timer); };
  }, [url, invite.expiresAt]);
  return <AdminModal label="端末登録用QR" onClose={onClose} className="device-invite">
    <h2>追加する端末で読み取る</h2>
    <p>{invite.kind === "company" ? "登録した社内端末の利用期限はありません。" : `登録した端末はイベント ${invite.gameCode} の終了まで使えます。`}</p>
    <div className="device-qr-slot">{expired ? <p role="status">QRの有効期限を過ぎました。<br/>新しいQRを発行してください。</p> : qr ? <>
      {/* The QR is generated locally as a data URL and must not be sent to an image optimizer. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={qr} alt="社内端末の登録QR" width={252} height={252}/>
    </> : <p role="status">QRを準備中…</p>}</div>
    <p className="device-qr-expiry">登録用QRは発行から10分・1回限り<br/>QRの有効期限：{date(invite.expiresAt)}まで</p>
    <button className="button secondary" disabled={expired} onClick={async () => {
      try { await navigator.clipboard.writeText(url); setCopied(true); setCopyError(""); }
      catch { setCopied(false); setCopyError("下のリンクを選択してコピーしてください。"); }
    }}><Copy size={18}/>{copied ? "コピーしました" : "登録リンクをコピー"}</button>
    <input aria-label="端末登録リンク" value={url} readOnly disabled={expired} onFocus={event => event.target.select()}/>
    <p className="fine">登録する端末にだけ渡してください。今後使うブラウザーで開いて登録します。</p>
    <p className="admin-form-message warning-text" role="alert">{copyError}</p>
  </AdminModal>;
}

function PasswordModal({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [visible, setVisible] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setError("");
    const hasSymbol = [...newPassword].some(char => { const code = char.charCodeAt(0); return code >= 33 && code <= 126 && !/[A-Za-z0-9]/.test(char); });
    if (newPassword.length < 12 || newPassword.length > 128 || !/[A-Z]/.test(newPassword) || !/[a-z]/.test(newPassword) || !/[0-9]/.test(newPassword) || !hasSymbol) {
      setError("新しいパスワードは12〜128文字で、半角の英大文字・英小文字・数字・記号をすべて含めてください。"); return;
    }
    if (newPassword !== confirmPassword) { setError("確認用のパスワードが一致しません。"); return; }
    setBusy(true);
    let changed = false;
    try {
      const response = await fetch("/api/admin/password", { method: "POST", cache: "no-store", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ currentPassword, newPassword, confirmPassword }) });
      if (!response.ok) {
        const result = await response.json();
        const retry = Number(response.headers.get("Retry-After") || 0);
        throw new Error(retry ? `${result.error}（約${Math.ceil(retry / 60)}分後）` : result.error || "パスワードを変更できませんでした。");
      }
      setCurrentPassword(""); setNewPassword(""); setConfirmPassword("");
      changed = true;
    } catch (cause) { setError(cause instanceof Error ? cause.message : "接続を確認してお試しください。"); }
    finally { setBusy(false); }
    // A confirmed password change is independent of any later status refresh.
    if (changed) onChanged();
  }
  return <AdminModal label="管理者パスワードの変更" onClose={onClose} busy={busy} className="password-modal">
    <h2>管理者パスワードの変更</h2>
    <p className="fine">12〜128文字で、半角の英大文字・英小文字・数字・記号をすべて含めてください。</p>
    <form onSubmit={submit}>
      <label htmlFor="current-admin-password">現在のパスワード</label>
      <input id="current-admin-password" name="currentPassword" type={visible ? "text" : "password"} autoComplete="current-password" value={currentPassword} onChange={event => setCurrentPassword(event.target.value)} maxLength={512} required disabled={busy}/>
      <label htmlFor="new-admin-password">新しいパスワード</label>
      <input id="new-admin-password" name="newPassword" type={visible ? "text" : "password"} autoComplete="new-password" value={newPassword} onChange={event => setNewPassword(event.target.value)} minLength={12} maxLength={128} required disabled={busy}/>
      <label htmlFor="confirm-admin-password">新しいパスワード（確認）</label>
      <input id="confirm-admin-password" name="confirmPassword" type={visible ? "text" : "password"} autoComplete="new-password" value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)} minLength={12} maxLength={128} required disabled={busy}/>
      <label className="password-visibility"><input type="checkbox" checked={visible} onChange={event => setVisible(event.target.checked)} disabled={busy}/>パスワードを表示</label>
      <div className="password-change-message"><p className="warning-text" role="alert">{error}</p></div>
      <button className="button primary wide" disabled={busy || !currentPassword || !newPassword || !confirmPassword}>{busy ? "変更しています…" : "パスワードを変更"}</button>
    </form>
  </AdminModal>;
}

function DeviceRow({ device, currentDeviceId, busy, onRevoke }: { device: Device; currentDeviceId?: string; busy: boolean; onRevoke: (device: Device) => void }) {
  return <article className={device.active ? "" : "device-inactive"}>
    <div><b>{device.name}{device.id === currentDeviceId ? "（この端末）" : ""}</b><p>{device.kind === "company" ? "社内端末" : `イベント ${device.gameCode} 限定`} · {device.active ? "利用可能" : "利用停止"}</p><small>最終利用：{date(device.lastSeenAt)}</small></div>
    <button className="button secondary" disabled={busy || !device.active} onClick={() => onRevoke(device)}>利用停止</button>
  </article>;
}

export default function StaffPage() {
  const [status, setStatus] = useState<StaffStatus | null>(null), [games, setGames] = useState<GameSummary[]>([]), [devices, setDevices] = useState<Device[]>([]);
  const [adminRequired, setAdminRequired] = useState(false), [passwordOpen, setPasswordOpen] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [deviceState, setDeviceState] = useState<"loading" | "ready" | "auth-required" | "error">("loading");
  const [passwordChanged, setPasswordChanged] = useState(false), [passwordRefreshFailed, setPasswordRefreshFailed] = useState(false);
  const [kind, setKind] = useState("company"), [gameCode, setGameCode] = useState(""), [invite, setInvite] = useState<Invite | null>(null);
  const activeDevices = devices.filter(device => device.active);
  const stoppedDevices = devices.filter(device => !device.active);
  const loadDevices = useCallback(async (signal?: AbortSignal) => {
    setDeviceState("loading");
    try {
      const result = await deviceApi("", undefined, signal);
      if (signal?.aborted) return;
      setDevices(result.devices); setDeviceState("ready"); setAdminRequired(false);
    } catch (cause) {
      if (!signal?.aborted) {
        setDevices([]);
        setDeviceState((cause as { code?: string }).code === "ADMIN_AUTH_REQUIRED" ? "auth-required" : "error");
      }
      throw cause;
    }
  }, []);
  const refresh = useCallback(async (signal?: AbortSignal) => {
    const current = await fetchStaffStatus(signal);
    if (signal?.aborted) return;
    setStatus(current);
    if (!current.admin) { setGames([]); setDevices([]); setAdminRequired(false); setInvite(null); return; }
    const loadGames = async () => {
      const result = await deviceApi("?view=games&admin=1", undefined, signal);
      if (!signal?.aborted) setGames(result.games);
    };
    if (current.adminFresh) await Promise.all([loadGames(), loadDevices(signal)]);
    else { setDevices([]); setDeviceState("auth-required"); await loadGames(); }
  }, [loadDevices]);
  const handleFailure = useCallback((cause: unknown) => {
    const failure = cause as Error & { code?: string };
    if (failure.code === "ADMIN_AUTH_REQUIRED") {
      setAdminRequired(true); setDeviceState("auth-required"); setDevices([]); setInvite(null);
    } else setError(failure.message || "接続を確認してください。");
  }, []);
  useEffect(() => {
    const abort = new AbortController();
    // refresh updates state after the authentication request has completed.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh(abort.signal).catch(cause => { if (!abort.signal.aborted) handleFailure(cause); });
    return () => abort.abort();
  }, [refresh, handleFailure]);
  async function perform(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError("");
    try { await task(); }
    catch (cause) { handleFailure(cause); }
    finally { setBusy(false); }
  }
  function handlePasswordChanged() {
    setPasswordOpen(false);
    setPasswordChanged(true);
    setPasswordRefreshFailed(false);
    setError("");
    void refresh().catch(() => setPasswordRefreshFailed(true));
  }
  function revokeDevice(device: Device) {
    if (window.confirm(`「${device.name}」の利用を停止します。再利用には登録し直しが必要です。`)) void perform(async () => { await deviceApi("", { action: "revoke", id: device.id }); await refresh(); });
  }
  return <div className="staff-workspace">
    <StaffNavigation current="staff"/>
    <main className={!status?.admin ? "admin-login-layout" : "staff-overview"}>
      <div className="staff-page-title staff-overview-title">
        <div><h1>{status && !status.admin ? "管理者ログイン" : "管理者設定"}</h1>{status?.admin ? <p>端末の登録・利用停止と、管理者パスワードを管理します。</p> : null}</div>
        {status?.admin ? <span className="staff-access-badge"><ShieldCheck size={18} aria-hidden="true"/>管理者としてログイン中</span> : null}
      </div>
      {error ? <p className="staff-overview-error warning-text" role="alert">{error}<button className="text-button" disabled={busy} onClick={() => void perform(refresh)}>再確認</button></p> : null}
      {!status ? <p role="status">ログイン状態を確認しています…</p> : !status.admin ? <>
        <StaffLogin onAuthenticated={() => void perform(refresh)}/>
        {status.access && status.access.kind !== "admin" ? <p className="registered-device-entry"><Link prefetch={false} className="button secondary" href="/operate">ゲーム操作へ</Link></p> : null}
      </> : <>
        <div className="device-management">
          <section className="staff-card device-setup-card">
            <h2><Plus size={21} aria-hidden="true"/>端末を登録</h2>
            <div className="device-setting-field"><label htmlFor="device-kind">利用範囲</label><select id="device-kind" value={kind} disabled={busy} onChange={event => setKind(event.target.value)}><option value="company">社内端末</option><option value="event">イベント限定</option></select></div>
            <div className="device-setting-field"><label htmlFor="device-game">対象イベント</label><select id="device-game" value={kind === "event" ? gameCode : ""} disabled={busy || kind !== "event"} onChange={event => setGameCode(event.target.value)}><option value="">{kind === "company" ? "すべての社内イベント" : "イベントを選ぶ"}</option>{kind === "event" ? games.map(game => <option key={game.code} value={game.code}>{game.title}（{game.code}）</option>) : null}</select></div>
            <p className="fine device-setting-help">{kind === "company" ? <>利用日数の制限はありません。<br/>管理者が利用を停止するまで使えます。</> : <>選んだイベントの終了まで使えます。<br/>ほかのイベントは操作できません。</>}</p>
            <button className="button primary" disabled={busy || (kind === "event" && !gameCode)} onClick={() => void perform(async () => setInvite(await deviceApi("", { action: "invite", kind, gameCode: kind === "event" ? gameCode : null })))}>登録QRを表示</button>
          </section>
          <section className="staff-card device-setup-card">
            <h2><LockKeyhole size={21} aria-hidden="true"/>管理者パスワード</h2>
            <p className="device-login-method">パスワードでログイン</p>
            <p className="device-password-rule">12文字以上・<span>英大文字</span>・<span>英小文字</span>・<span>数字</span>・<span>記号</span></p>
            <p className="fine device-setting-help">管理者だけがパスワードを管理します。<br/>社内端末には登録QRを使います。</p>
            <button className="button secondary" disabled={busy} onClick={() => setPasswordOpen(true)}>パスワードを変更</button>
          </section>
          <section className="staff-card device-list">
            <div className="section-heading"><h2>登録した端末</h2><button className="text-button" disabled={busy || deviceState === "loading"} onClick={() => void perform(loadDevices)}><RefreshCw size={16} aria-hidden="true"/>更新</button></div>
            {deviceState === "loading" ? <p role="status">登録した端末を確認しています…</p> : deviceState === "auth-required" ? <div className="device-confirmation"><p>端末の管理には、パスワードの再確認が必要です。</p><button className="button secondary" disabled={busy} onClick={() => setAdminRequired(true)}>管理者パスワードを再確認</button></div> : deviceState === "error" ? <p>端末一覧を取得できませんでした。「更新」で再確認してください。</p> : activeDevices.length ? activeDevices.map(device => <DeviceRow key={device.id} device={device} currentDeviceId={status.access?.id} busy={busy} onRevoke={revokeDevice}/>) : <p>{devices.length ? "利用可能な端末はありません。" : "登録済みの端末はありません。"}</p>}
            {deviceState === "ready" && stoppedDevices.length ? <details className="device-history">
              <summary>利用停止済み（{stoppedDevices.length}台）</summary>
              {stoppedDevices.map(device => <DeviceRow key={device.id} device={device} currentDeviceId={status.access?.id} busy={busy} onRevoke={revokeDevice}/>)}
            </details> : null}
          </section>
        </div>
        <div className="admin-page-footer"><button className="text-button" disabled={busy} onClick={() => void perform(async () => { await logoutStaff(); setInvite(null); setPasswordOpen(false); setPasswordChanged(false); setPasswordRefreshFailed(false); await refresh(); })}>管理者ログアウト</button></div>
      </>}
      {status?.admin && invite ? <InviteCard key={invite.token} invite={invite} onClose={() => setInvite(null)}/> : null}
      {status?.admin && passwordOpen ? <PasswordModal onClose={() => setPasswordOpen(false)} onChanged={handlePasswordChanged}/> : null}
      {status?.admin && adminRequired ? <AdminModal label="管理者の確認" onClose={() => setAdminRequired(false)} className="admin-reauth-modal"><StaffLogin admin onAuthenticated={() => void perform(refresh)}/></AdminModal> : null}
    </main>
    {passwordChanged ? <section className="admin-password-toast" role="status" aria-live="polite" aria-label="パスワード変更の完了">
      <p className="admin-page-success"><CircleCheck size={20} aria-hidden="true"/><span>管理者パスワードを変更しました。</span></p>
      {passwordRefreshFailed ? <p className="admin-password-refresh-note">画面情報を更新できませんでした。<button className="text-button" disabled={busy} onClick={() => void perform(async () => { await refresh(); setPasswordRefreshFailed(false); })}>再確認</button></p> : null}
      <button className="icon-button admin-notice-dismiss" aria-label="パスワード変更の通知を閉じる" onClick={() => { setPasswordChanged(false); setPasswordRefreshFailed(false); }}><X size={18}/></button>
    </section> : null}
  </div>;
}
