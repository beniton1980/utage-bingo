"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Monitor, ShieldCheck } from "lucide-react";
import Link from "next/link";
export default function RegisterDevicePage() {
  const [invite, setInvite] = useState(""), [name, setName] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState(""), [complete, setComplete] = useState(false);
  const captured = useRef(false);
  useEffect(() => {
    if (captured.current) return;
    captured.current = true;
    const url = new URL(window.location.href), token = new URLSearchParams(url.hash.slice(1)).get("invite") || "";
    // Capture the browser-only fragment after hydration, then remove the credential from the address bar.
    setInvite(token); url.hash = ""; history.replaceState({}, "", url);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Validate the browser-only fragment captured on mount.
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) setError("管理者から受け取った端末登録QRかリンクを開いてください。");
  }, []);
  async function submit(event: FormEvent) {
    event.preventDefault(); if (busy) return; setBusy(true); setError("");
    try {
      const response = await fetch("/api/devices", { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ action: "accept", invite, name }) });
      const result = await response.json(); if (!response.ok) throw new Error(result.error || "登録できませんでした。");
      setInvite(""); setComplete(true);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return <div className="staff-workspace"><header className="staff-page-header"><Link prefetch={false} className="brand" href="/">宴のビンゴ</Link></header><main className="device-register"><section className="staff-card"><h1>{complete ? "端末を登録しました" : "社内端末の登録"}</h1>{complete ? <><ShieldCheck size={40} aria-hidden="true"/><p>次回から、このブラウザーで開けば利用できます。</p><Link prefetch={false} className="button primary wide" href="/operate">ゲーム操作へ</Link></> : <form onSubmit={submit}><p>今後ビンゴで使うブラウザーで登録してください。</p><label htmlFor="register-device-name"><Monitor size={18} aria-hidden="true"/>端末の名前</label><input id="register-device-name" value={name} onChange={e => setName(e.target.value)} maxLength={32} placeholder="例：社内タブレット②" required disabled={busy}/><button className="button primary wide" disabled={busy || !invite || !name.trim()}>{busy ? "登録しています…" : "この端末を登録する"}</button><p className="fine">登録済みの場合は、新しい登録に切り替わります。</p></form>}<p className="admin-form-message warning-text" role="alert">{error}</p></section></main></div>;
}
