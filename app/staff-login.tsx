"use client";

import { useEffect, useState, type FormEvent } from "react";
import { LockKeyhole } from "lucide-react";

export type DeviceCheck = { reason: "none" | "duplicate" | "malformed" | "unknown" | "revoked" | "mismatch" | "ended" | "active"; cookieCount: number; name?: string; revokedAt?: number };
export type StaffStatus = { authenticated: boolean; configured: boolean; expiresAt?: number | null; admin?: boolean; adminFresh?: boolean; access?: { id: string; name: string; kind: "admin" | "company" | "event"; gameCode: string | null; expiresAt: number | null } | null; deviceCheck?: DeviceCheck };

/** Plain-language result of the read-only registration check shown on an unregistered screen. */
export function describeDeviceCheck(check: DeviceCheck | undefined): string {
  if (!check) return "";
  const at = (ms?: number) => ms ? new Date(ms).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
  switch (check.reason) {
    case "none": return check.cookieCount === 0 ? "このブラウザーから、このサイトの保存情報が1つも届いていません。" : "端末登録の情報が届いていません（ほかの保存情報は届いています）。";
    case "duplicate": return "端末登録の情報が2つ以上届いています。";
    case "malformed": return "端末登録の情報の形式が正しくありません。";
    case "unknown": return "届いた端末登録の情報に該当する登録がありません。";
    case "revoked": return `利用停止済みの登録「${check.name ?? ""}」（${at(check.revokedAt)}停止）の情報が届いています。`;
    case "mismatch": return "登録したときと管理者設定が一致しません。";
    case "ended": return `イベント用の登録「${check.name ?? ""}」で、対象のイベントが終了しています。`;
    case "active": return `有効な登録「${check.name ?? ""}」の情報が届いています。再読み込みしてください。`;
  }
}

export async function fetchStaffStatus(signal?: AbortSignal): Promise<StaffStatus> {
  const response = await fetch("/api/staff", { cache: "no-store", credentials: "same-origin", signal });
  if (!response.ok) throw new Error("管理者のログイン状態を確認できませんでした。");
  return response.json();
}

export async function logoutStaff(): Promise<void> {
  const response = await fetch("/api/staff", { method: "DELETE", credentials: "same-origin" });
  if (!response.ok) throw new Error("ログアウトできませんでした。もう一度お試しください。");
}

export function StaffLogin({ onAuthenticated, onCancel, admin = false }: { onAuthenticated: () => void; onCancel?: () => void; admin?: boolean }) {
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [error, setError] = useState("");
  const [probe, setProbe] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    fetchStaffStatus(abort.signal).then(status => setConfigured(status.configured)).catch(cause => {
      if (!abort.signal.aborted) setError(cause instanceof Error ? cause.message : "接続をご確認ください。");
    });
    return () => abort.abort();
  }, [probe]);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !password || configured === false) return;
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/staff", {
        method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password }),
      });
      const result = await response.json();
      if (!response.ok) {
        const retry = Number(response.headers.get("Retry-After") || 0);
        throw new Error(retry ? `${result.error}（約${Math.ceil(retry / 60)}分後）` : result.error || "ログインできませんでした。");
      }
      setPassword(""); onAuthenticated();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "接続を確認してお試しください。"); }
    finally { setBusy(false); }
  }
  return <section className="staff-login entry-panel" aria-labelledby="staff-login-title">
    <div className="entry-intro"><LockKeyhole size={26} aria-hidden="true"/><h2 id="staff-login-title">{admin ? "管理者の確認" : "管理者ログイン"}</h2>{admin ? <p>端末を管理するため、パスワードをもう一度入力してください。</p> : null}</div>
    {configured === false ? <p className="warning-text" role="status">管理者ログインの準備ができていません。</p> : <form onSubmit={submit}>
      <label htmlFor="staff-password">管理者パスワード</label>
      <input id="staff-password" name="password" type={visible ? "text" : "password"} autoComplete="current-password" value={password} maxLength={512} required onChange={event => setPassword(event.target.value)} disabled={busy}/>
      <label className="password-visibility"><input type="checkbox" checked={visible} onChange={event => setVisible(event.target.checked)}/>パスワードを表示</label>
      <button className="button primary wide admin-login-submit" disabled={busy || !password || configured === null}>{busy ? "確認しています…" : admin ? "確認する" : "ログインする"}</button>
    </form>}
    <p className="admin-form-message warning-text" role="alert">{error}</p>
    {error && configured === null ? <button className="text-button" onClick={() => { setError(""); setProbe(value => value + 1); }}>接続を確認し直す</button> : null}
    {onCancel ? <button className="text-button" onClick={onCancel} disabled={busy}>戻る</button> : null}
  </section>;
}

export default StaffLogin;
