"use client";
import { useEffect, useRef, useState } from "react";
import { ChevronUp } from "lucide-react";
import type { ContinuousInterval } from "../lib/bingo-engine";
import type { SendCommand } from "./host-controls";

const options = [{ value: 3000, label: "3秒・速め" }, { value: 5000, label: "5秒・標準" }, { value: 8000, label: "8秒・ゆっくり" }] as const;
export default function DrawInterval({ value, autoStop, disabled, send }: { value: ContinuousInterval; autoStop: boolean; disabled: boolean; send: SendCommand }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    root.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus();
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  return <div className="draw-interval" ref={root} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }} onKeyDown={e => {
    if (e.key === "Escape") { e.preventDefault(); setOpen(false); trigger.current?.focus(); }
  }}>
    <button ref={trigger} type="button" className="interval-trigger" aria-label={`抽選間隔を変更、現在${value / 1000}秒`} aria-haspopup="listbox" aria-expanded={open} aria-controls="dock-interval-options" disabled={disabled} onClick={() => setOpen(!open)} onKeyDown={e => { if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); setOpen(true); } }}>
      <span>{value / 1000}秒間隔{autoStop ? " · ビンゴ自動停止" : ""}</span><ChevronUp size={16} aria-hidden="true"/>
    </button>
    {open ? <div className="interval-popover">
      <p>次の抽選までの間隔</p>
      <div id="dock-interval-options" role="listbox" aria-label="抽選間隔" onKeyDown={e => {
        if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) return;
        e.preventDefault();
        const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="option"]')];
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const next = e.key === "Home" ? 0 : e.key === "End" ? buttons.length - 1 : (index + (e.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
        buttons[next]?.focus();
      }}>
        {options.map(option => <button type="button" key={option.value} role="option" aria-selected={value === option.value} tabIndex={value === option.value ? 0 : -1} disabled={disabled} onClick={async () => {
          setOpen(false); trigger.current?.focus();
          if (option.value !== value) await send({ type: "set-continuous-interval", intervalMs: option.value });
        }}>{option.label}<span aria-hidden="true">{value === option.value ? "✓" : ""}</span></button>)}
      </div>
      <small>変更後は、選んだ秒数を待って次へ進みます。</small>
    </div> : null}
  </div>;
}
