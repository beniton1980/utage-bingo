import Link from "next/link";
import { House, Monitor, ShieldCheck } from "lucide-react";

export default function StaffNavigation({ current }: { current: "operate" | "staff" }) {
  return <header className="staff-page-header staff-navigation-header">
    <Link prefetch={false} className="brand" href="/">宴のビンゴ</Link>
    <nav className="staff-navigation" aria-label="主な画面">
      <Link prefetch={false} className="staff-home-link" href="/"><House size={20} aria-hidden="true"/>ホームへ</Link>
      <Link prefetch={false} href="/operate" aria-current={current === "operate" ? "page" : undefined}><Monitor size={20} aria-hidden="true"/>ゲーム操作</Link>
      <Link prefetch={false} href="/staff" aria-current={current === "staff" ? "page" : undefined}><ShieldCheck size={20} aria-hidden="true"/>管理者設定</Link>
    </nav>
  </header>;
}
