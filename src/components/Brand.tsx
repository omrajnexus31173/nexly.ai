import Link from "next/link";

export function Brand({ compact = false, href = "/" }: { compact?: boolean; href?: string }) {
  return <Link href={href} className="ws-brand inline-flex items-center gap-2.5 font-extrabold tracking-[-0.045em]" style={{ fontSize: compact ? 15 : 18 }}>
    <span className="relative grid h-8 w-8 place-items-center rounded-[10px] text-white shadow-[0_6px_16px_rgba(92,76,245,.28)]" style={{ background: "linear-gradient(135deg,#7062ff,#4332d9)" }}>
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 19V5h3.2l9.6 10.1V5H20v14h-3.2L7.2 8.9V19H4Z" fill="currentColor"/></svg>
      <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-emerald-300 ring-2 ring-white" />
    </span>
    <span>NEXLY<span style={{ color: "var(--brand)" }}>.AI</span></span>
  </Link>;
}
