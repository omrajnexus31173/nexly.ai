/**
 * Monthly AI usage summary — pure computation shared by the server
 * (/api/usage), the usage-ring client component, and tests.
 *
 * Source of truth is the `model_usage_logs` ledger: every billable
 * provider call is logged with its estimated cost in cents (per-model
 * token rates × actual tokens), so different models price differently
 * and the summary never pretends requests are interchangeable units.
 * Only `status = "success"` rows count — failed calls log cost 0 and
 * are excluded, matching the budget enforcement in providers.ts.
 *
 * The "limit" is the user's own configured monthly budget
 * (`user_settings.monthly_budget_cents`). This app has no plan/unlimited
 * tier: a zero budget means paid models are paused by design, which is
 * reported as `unbudgeted` — never dressed up as "unlimited".
 */

export type UsageRingState = "normal" | "warning" | "nearly" | "exhausted" | "unbudgeted";

export interface UsageSummaryInput {
  /** Sum of costCents over successful calls in the current period. */
  spentCents: number;
  /** User-configured monthly budget in cents (0 = not configured). */
  budgetCents: number;
  /** Whether the user has enabled paid model usage at all. */
  allowPaidModels: boolean;
  /** Successful billable calls in the period (local-model calls are free and unlogged). */
  requestCount: number;
  inputTokens: number;
  outputTokens: number;
  /** ISO timestamps bounding the accounting period (calendar month). */
  periodStart: string;
  periodEnd: string;
}

export interface UsageSummary extends UsageSummaryInput {
  /** Spend normalized to non-negative integers. */
  usedCents: number;
  totalCents: number;
  /** max(0, budget − used); 0 when unbudgeted. */
  remainingCents: number;
  /** Amount spent beyond the budget (0 when within budget). */
  overByCents: number;
  /** used/budget × 100, one decimal; null when no budget is configured. */
  percent: number | null;
  /** Integer 0–100 used to draw the ring; 0 when unbudgeted. */
  ringPercent: number;
  state: UsageRingState;
}

const WARNING_AT = 70;
const NEARLY_AT = 90;

export function computeUsageSummary(input: UsageSummaryInput): UsageSummary {
  const usedCents = Math.max(0, Math.round(Number(input.spentCents) || 0));
  const totalCents = Math.max(0, Math.round(Number(input.budgetCents) || 0));
  const budgeted = totalCents > 0;

  // Display percent is rounded to one decimal; state thresholds compare
  // the EXACT ratio so "exhausted" only fires when spend truly reaches
  // the budget (the same comparison budget enforcement makes).
  const exactPercent = budgeted ? (usedCents / totalCents) * 100 : 0;
  const percent = budgeted ? Math.round(exactPercent * 10) / 10 : null;
  const ringPercent = budgeted ? Math.min(100, Math.max(0, Math.round(exactPercent))) : 0;

  let state: UsageRingState;
  if (!budgeted) state = "unbudgeted";
  else if (exactPercent >= 100) state = "exhausted";
  else if (exactPercent >= NEARLY_AT) state = "nearly";
  else if (exactPercent >= WARNING_AT) state = "warning";
  else state = "normal";

  return {
    ...input,
    spentCents: usedCents,
    budgetCents: totalCents,
    requestCount: Math.max(0, Math.round(Number(input.requestCount) || 0)),
    inputTokens: Math.max(0, Math.round(Number(input.inputTokens) || 0)),
    outputTokens: Math.max(0, Math.round(Number(input.outputTokens) || 0)),
    usedCents,
    totalCents,
    remainingCents: budgeted ? Math.max(0, totalCents - usedCents) : 0,
    overByCents: budgeted ? Math.max(0, usedCents - totalCents) : 0,
    percent,
    ringPercent,
    state,
  };
}

/** Format cents as a dollar string: 12345 → "$123.45", 5 → "$0.05". */
export function formatCents(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(Math.round(cents));
  return `${sign}$${Math.floor(abs / 100).toLocaleString("en-US")}.${String(abs % 100).padStart(2, "0")}`;
}
