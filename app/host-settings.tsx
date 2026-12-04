"use client";
import type { ReactNode } from "react";

const sections = [
  { id: "paper", label: "紙カード" },
  { id: "settings", label: "音" },
  { id: "drawing", label: "抽選設定" },
  { id: "display", label: "画面共有" },
  { id: "utility", label: "終了・復帰" },
] as const;
export type HostSettingSection = typeof sections[number]["id"];

export default function HostSettings({ panels, selected, onSelect }: {
  panels: Record<HostSettingSection, ReactNode>; selected: HostSettingSection; onSelect: (section: HostSettingSection) => void;
}) {
  return <section className="settings-workspace" aria-label="運営メニュー">
    <div className="settings-nav" role="group" aria-label="設定項目">
      {sections.map(({id,label}) => <button key={id} type="button" className="settings-choice" id={`choose-${id}`} aria-controls={`settings-${id}`} aria-pressed={selected===id} onClick={()=>onSelect(id)}>
        <span>{label}</span>
      </button>)}
    </div>
    <div className="settings-content">
      {sections.map(({id,label}) => <section key={id} className="settings-pane" id={`settings-${id}`} aria-labelledby={`choose-${id}`} hidden={selected!==id}>
        <header className="settings-pane-heading"><h2>{label}</h2></header>
        <div className="settings-pane-body" tabIndex={0} aria-label={label.endsWith("設定") ? label : `${label}の設定`}>{panels[id]}</div>
      </section>)}
    </div>
  </section>;
}
