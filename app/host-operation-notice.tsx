"use client";

import { useState } from "react";
import { CircleAlert, X } from "lucide-react";

export default function HostOperationNotice({ title, message, hidden, onSettings }: {
  title: string; message: string; hidden: boolean; onSettings?: () => void;
}) {
  const [dismissed, setDismissed] = useState(false);
  if (dismissed) return null;
  return <aside className="host-operation-notice" role="status" hidden={hidden}>
    <CircleAlert size={20} aria-hidden="true"/>
    <div><strong>{title}</strong><p>{message}</p>{onSettings ? <button className="text-button" onClick={onSettings}>画面の設定を開く</button> : null}</div>
    <button className="icon-button" aria-label="端末の状態の案内を閉じる" onClick={() => setDismissed(true)}><X size={18}/></button>
  </aside>;
}
