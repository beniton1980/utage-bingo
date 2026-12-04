"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Copy, QrCode, Share2, X } from "lucide-react";

// Render only while this participant's game is accepting new cards.
export default function PlayerInvite({ title, code, joinUrl, online, total, children }: {
  title: string; code: string; joinUrl: string; online: boolean; total: number; children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [showLink, setShowLink] = useState(false);
  const [sharing, setSharing] = useState(false);
  const modal = useRef<HTMLElement>(null);
  const shareLock = useRef(false);
  const available = online && total < 70;
  const availability = !online ? "接続が戻ると招待できます。" : "受付がいっぱいになりました。幹事にお知らせください。";

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const bodyOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const items = () => [...(modal.current?.querySelectorAll<HTMLElement>("button:not(:disabled), textarea") || [])];
    items()[0]?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
      if (event.key !== "Tab") return;
      const list = items(), first = list[0], last = list.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = bodyOverflow;
      document.removeEventListener("keydown", onKey);
      if (previous?.isConnected) previous.focus();
    };
  }, [open]);

  async function copyLink() {
    if (!available) return;
    try { await navigator.clipboard.writeText(joinUrl); setMessage("参加リンクをコピーしました。送信先に貼り付けてください。"); }
    catch { setShowLink(true); setMessage("コピーできませんでした。下の参加リンクを長押ししてコピーするか、QRコードを見せてください。"); }
  }
  async function shareLink() {
    if (!available || shareLock.current) return;
    setMessage("");
    if (typeof navigator.share !== "function") { await copyLink(); return; }
    shareLock.current = true; setSharing(true);
    try {
      // Only the public join URL is passed: never the current URL, card, or recovery token.
      await navigator.share({ title: title + "｜宴のビンゴ", text: "一緒にビンゴに参加しましょう。参加コード：" + code, url: joinUrl });
    } catch (error) {
      if ((error as { name?: string }).name !== "AbortError") setMessage("共有画面を開けませんでした。「リンクをコピー」かQRコードをご利用ください。");
    } finally { shareLock.current = false; setSharing(false); }
  }

  return <>
    <section className="player-invite" aria-label="ほかの人を招待">
      <div><b>お隣の方も、一緒に。</b><p>{available ? "参加できたら、あなたのスマホから招待できます。" : availability}</p></div>
      <button className="button secondary wide" disabled={!available} onClick={() => { setMessage(""); setShowLink(false); setOpen(true); }}><QrCode size={18}/>ほかの人を招待する</button>
    </section>
    {open ? <div className="modal-backdrop" onClick={() => setOpen(false)}>
      <section ref={modal} className="modal invite-modal" role="dialog" aria-modal="true" aria-labelledby="invite-title" onClick={e => e.stopPropagation()}>
        <button className="modal-close icon-button" aria-label="招待を閉じる" onClick={() => setOpen(false)}><X size={22}/></button>
        <h2 id="invite-title">このゲームに招待する</h2>
        <p className="invite-game-name">{title}</p>
        {available ? <>
          <p className="invite-how">近くの方に、このQRコードを見せてください。</p>
          <div className="invite-qr">{children}</div>
          <p className="invite-code-label">参加コード <b>{code}</b></p>
          {message ? <p className="invite-message" role="status">{message}</p> : null}
          <button className="button primary wide" disabled={sharing} onClick={shareLink}><Share2 size={18}/>{sharing ? "共有画面を開いています…" : "参加リンクを共有"}</button>
          <button className="text-button invite-copy" onClick={copyLink}><Copy size={16}/>リンクをコピー</button>
          <button className="text-button invite-link-toggle" aria-expanded={showLink} onClick={() => setShowLink(!showLink)}>{showLink ? "リンクの表示を閉じる" : "参加用リンクを表示"}</button>
          {showLink ? <><label htmlFor="invite-link">参加用リンク</label><textarea id="invite-link" value={joinUrl} readOnly onFocus={e => e.target.select()}/></> : null}
          <p className="fine invite-note">招待された方には、その方の新しいカードが発行されます。受付中だけ参加できます。</p>
        </> : <p role="status">{availability}</p>}
      </section>
    </div> : null}
  </>;
}
