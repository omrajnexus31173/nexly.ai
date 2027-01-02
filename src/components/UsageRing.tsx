"use client";

/**
 * UsageRing — compact circular indicator of this month's AI spend vs the
 * user's configured budget, shown in the workspace top bar.
 *
 * All numbers come from GET /api/usage (server-side ledger aggregate);
 * the component only renders them. It refetches on mount, whenever the
 * parent bumps `refreshToken` (agent run finished, conversation switched),
 * and when the window regains focus — so after every billable request the
 * ring reflects the new ledger state without a page refresh.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { formatCents, type UsageSummary } from "@/lib/usage-summary";
import { formatNumberDeterministic } from "./DateText";

const STATE_COLORS: Record<UsageSummary["state"], string> = {
  normal: "#10b981",
  warning: "#f59e0b",
  nearly: "#fb923c",
  exhausted: "#f43f5e",
  unbudgeted: "rgba(255,255,255,.45)",
};

const SIZE = 34;
const RADIUS = 14;
const STROKE = 3.5;
const CIRC = 2 * Math.PI * RADIUS;

function resetLabel(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function UsageRing({ refreshToken = 0 }: { refreshToken?: number }) {
  const [summary, setSummary] = useState<UsageSummary | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  const load = useCallback(() => {
    fetch("/api/usage", { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status));
        return (await res.json()) as UsageSummary;
      })
      .then((data) => { setSummary(data); setFailed(false); })
      .catch(() => setFailed(true));
  }, []);

  useEffect(() => { load(); }, [load, refreshToken]);

  useEffect(() => {
    const onFocus = () => { load(); };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [load]);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
        setPinned(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { setOpen(false); setPinned(false); }
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const state = summary?.state ?? "unbudgeted";
  const color = STATE_COLORS[state];
  const ringPercent = summary?.ringPercent ?? 0;
  const centerText = !summary ? "" : summary.percent === null ? "—" : summary.percent >= 100 ? "100%" : `${Math.round(summary.percent)}%`;

  const ariaText = !summary
    ? failed ? "AI usage unavailable" : "Loading AI usage"
    : summary.percent === null
      ? `AI usage this month: ${formatCents(summary.usedCents)} spent, no monthly budget set`
      : summary.state === "exhausted"
        ? `AI usage limit reached: ${formatCents(summary.usedCents)} of ${formatCents(summary.totalCents)} budget used`
        : `AI usage this month: ${formatCents(summary.usedCents)} of ${formatCents(summary.totalCents)} budget used (${Math.round(summary.percent)}%)`;

  return (
    <div
      ref={wrapRef}
      className="usage-ring-wrap"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => { if (!pinned) setOpen(false); }}
    >
      <button
        type="button"
        className="usage-ring-btn"
        aria-label={ariaText}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={ariaText}
        onClick={() => { setPinned((v) => !v); setOpen(true); load(); }}
        onFocus={() => setOpen(true)}
        onBlur={() => { if (!pinned) setOpen(false); }}
      >
        <svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden="true">
          <circle cx={SIZE / 2} cy={SIZE / 2} r={RADIUS} fill="none" stroke="rgba(255,255,255,.16)" strokeWidth={STROKE} />
          {summary && summary.percent !== null && (
            <circle
              cx={SIZE / 2}
              cy={SIZE / 2}
              r={RADIUS}
              fill="none"
              stroke={color}
              strokeWidth={STROKE}
              strokeLinecap="round"
              strokeDasharray={`${(ringPercent / 100) * CIRC} ${CIRC}`}
              transform={`rotate(-90 ${SIZE / 2} ${SIZE / 2})`}
              style={{ transition: "stroke-dasharray .5s ease, stroke .3s ease" }}
            />
          )}
          <text
            x={SIZE / 2}
            y={SIZE / 2 + 3}
            textAnchor="middle"
            fontSize="8"
            fontWeight="700"
            fill="currentColor"
          >
            {centerText}
          </text>
        </svg>
      </button>

      {open && summary && (
        <div className="usage-ring-pop" role="dialog" aria-label="AI usage this month">
          <div className="usage-ring-pop-title">AI Usage — {new Date(summary.periodStart).toLocaleDateString(undefined, { month: "long" })}</div>
          {summary.percent === null ? (
            <>
              <div className="usage-ring-row"><span>Spent this month</span><strong>{formatCents(summary.usedCents)}</strong></div>
              <div className="usage-ring-row"><span>Monthly budget</span><strong>Not set</strong></div>
              <p className="usage-ring-note">
                Paid models stay paused until you allow paid usage and set a monthly budget in Settings.
                Local Architect requests are free and never count toward spend.
              </p>
            </>
          ) : (
            <>
              <div className="usage-ring-row"><span>Used</span><strong>{formatCents(summary.usedCents)}</strong></div>
              <div className="usage-ring-row"><span>Remaining</span><strong style={{ color: summary.state === "exhausted" ? "#f43f5e" : undefined }}>{formatCents(summary.remainingCents)}</strong></div>
              <div className="usage-ring-row"><span>Monthly budget</span><strong>{formatCents(summary.totalCents)}</strong></div>
              <div className="usage-ring-row"><span>Usage</span><strong>{summary.percent}%</strong></div>
              {summary.state === "exhausted" && (
                <p className="usage-ring-note" style={{ color: "#f43f5e" }}>
                  Limit reached — paid models pause until {resetLabel(summary.periodEnd)} or you raise the budget.
                  The free Local Architect remains available.
                </p>
              )}
            </>
          )}
          <div className="usage-ring-row usage-ring-sub"><span>Billable requests</span><strong>{formatNumberDeterministic(summary.requestCount)}</strong></div>
          <div className="usage-ring-row usage-ring-sub"><span>Tokens (in / out)</span><strong>{formatNumberDeterministic(summary.inputTokens)} / {formatNumberDeterministic(summary.outputTokens)}</strong></div>
          <div className="usage-ring-row usage-ring-sub"><span>Resets</span><strong>{resetLabel(summary.periodEnd)}</strong></div>
          <Link href="/settings" className="usage-ring-link" onClick={() => setOpen(false)}>Manage budget in Settings</Link>
        </div>
      )}
    </div>
  );
}
