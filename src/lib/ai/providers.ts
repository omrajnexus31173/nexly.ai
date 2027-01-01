import { and, desc, eq, gte, inArray, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { modelUsageLogs, providerCredentials, userSettings } from "@/db/schema";
import { decryptSecret } from "@/lib/security";
import { computeUsageSummary, type UsageSummary } from "@/lib/usage-summary";
import { AGENT_TOOL_DEFINITIONS } from "@/lib/agent/tools";

export type ProviderId = "local" | "openai" | "anthropic" | "gemini" | "deepseek";

export interface ModelDescriptor {
  id: string;
  label: string;
  provider: ProviderId;
  codingScore: number;
  reasoningScore: number;
  contextWindow: number;
  supportsTools: boolean;
  supportsStreaming: boolean;
  supportsVision: boolean;
  paid: boolean;
  inputCostPerMillionUsd: number;
  outputCostPerMillionUsd: number;
  maxOutputTokens: number;
}

export const MODEL_REGISTRY: ModelDescriptor[] = [
  { id: "nexly-local-architect", label: "NEXLY Local Architect (Deterministic)", provider: "local", codingScore: 5, reasoningScore: 5, contextWindow: 32000, supportsTools: true, supportsStreaming: true, paid: false, inputCostPerMillionUsd: 0, outputCostPerMillionUsd: 0, maxOutputTokens: 4096, supportsVision: false },
  { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite", provider: "gemini", codingScore: 8, reasoningScore: 8, contextWindow: 1_000_000, supportsTools: true, supportsStreaming: true, paid: true, inputCostPerMillionUsd: 0.3, outputCostPerMillionUsd: 2.5, maxOutputTokens: 16384, supportsVision: true },
  { id: "deepseek-chat", label: "DeepSeek Chat", provider: "deepseek", codingScore: 8, reasoningScore: 8, contextWindow: 128000, supportsTools: true, supportsStreaming: true, paid: true, inputCostPerMillionUsd: 0.27, outputCostPerMillionUsd: 1.1, maxOutputTokens: 8192, supportsVision: false },
  { id: "gpt-4.1-mini", label: "GPT-4.1 Mini", provider: "openai", codingScore: 8, reasoningScore: 8, contextWindow: 1_000_000, supportsTools: true, supportsStreaming: true, paid: true, inputCostPerMillionUsd: 0.4, outputCostPerMillionUsd: 1.6, maxOutputTokens: 16384, supportsVision: true },
  { id: "claude-haiku-4-5", label: "Claude Haiku 4.5", provider: "anthropic", codingScore: 8, reasoningScore: 8, contextWindow: 200000, supportsTools: true, supportsStreaming: true, paid: true, inputCostPerMillionUsd: 1.0, outputCostPerMillionUsd: 5.0, maxOutputTokens: 16384, supportsVision: true },
  { id: "gpt-4.1", label: "GPT-4.1", provider: "openai", codingScore: 9, reasoningScore: 9, contextWindow: 1_000_000, supportsTools: true, supportsStreaming: true, paid: true, inputCostPerMillionUsd: 2.0, outputCostPerMillionUsd: 8.0, maxOutputTokens: 16384, supportsVision: true },
  { id: "claude-sonnet-4-5", label: "Claude Sonnet 4.5", provider: "anthropic", codingScore: 10, reasoningScore: 10, contextWindow: 200000, supportsTools: true, supportsStreaming: true, paid: true, inputCostPerMillionUsd: 3.0, outputCostPerMillionUsd: 15.0, maxOutputTokens: 16384, supportsVision: true },
];

export interface ChatImageAttachment {
  name?: string;
  mediaType: string;
  /** Base64 payload without the data: URL prefix. */
  data: string;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  images?: ChatImageAttachment[];
  toolCallId?: string;
  toolName?: string;
  toolCalls?: ToolCallRequest[];
}

export interface ToolCallRequest {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  // Gemini 3.x function-calling requires echoing the per-part
  // thoughtSignature back on the following turn; preserved when present.
  thoughtSignature?: string;
}

export interface ProviderResponse {
  text: string;
  toolCalls: ToolCallRequest[];
  inputTokens: number;
  outputTokens: number;
}

export interface ProviderAvailability {
  provider: ProviderId;
  configured: boolean;
  source?: "environment" | "user_key";
  enabled: boolean;
  budgetCents: number;
  spentCents: number;
}

function envKeyFor(provider: ProviderId): string | undefined {
  switch (provider) {
    case "openai": return process.env.OPENAI_API_KEY;
    case "anthropic": return process.env.ANTHROPIC_API_KEY;
    case "gemini": return process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
    case "deepseek": return process.env.DEEPSEEK_API_KEY;
    default: return undefined;
  }
}

/** Calendar-month accounting period, server-local time — the same window
 *  budget enforcement uses, so the UI ring can never disagree with it. */
export function currentMonthStart(from: Date = new Date()): Date {
  const start = new Date(from);
  start.setDate(1);
  start.setHours(0, 0, 0, 0);
  return start;
}

export function nextMonthStart(from: Date = new Date()): Date {
  const start = currentMonthStart(from);
  start.setMonth(start.getMonth() + 1);
  return start;
}

export async function getProviderStatus(userId: string): Promise<{ availability: ProviderAvailability[]; allowPaidModels: boolean; monthlyBudgetCents: number }> {
  const [settings, stored] = await Promise.all([
    db.select().from(userSettings).where(eq(userSettings.userId, userId)).limit(1),
    db.select().from(providerCredentials).where(eq(providerCredentials.userId, userId)),
  ]);
  const byProvider = new Map(stored.map((entry) => [entry.provider as ProviderId, entry]));
  // Monthly spend is aggregated from the usage ledger so budget checks bind for
  // BOTH credential sources (Settings user keys and server environment keys).
  // providerCredentials.spentCents is kept as an all-time display counter only.
  const monthStart = currentMonthStart();
  const spendRows = await db.select({ provider: modelUsageLogs.provider, total: sql<number>`coalesce(sum(${modelUsageLogs.costCents}), 0)` }).from(modelUsageLogs).where(committedSpendWhere(userId, monthStart)).groupBy(modelUsageLogs.provider);
  const spentByProvider = new Map(spendRows.map((row) => [row.provider, Number(row.total) || 0]));
  const availability: ProviderAvailability[] = (["openai", "anthropic", "gemini", "deepseek"] as ProviderId[]).map((provider) => {
    const row = byProvider.get(provider);
    const envKey = envKeyFor(provider);
    return {
      provider,
      configured: Boolean(row?.apiKeyEncrypted || envKey),
      source: row?.apiKeyEncrypted ? "user_key" : envKey ? "environment" : undefined,
      enabled: row ? row.isEnabled && Boolean(row.apiKeyEncrypted || envKey) : Boolean(envKey),
      budgetCents: row?.budgetCents ?? 0,
      spentCents: spentByProvider.get(provider) ?? 0,
    };
  });
  return { availability, allowPaidModels: settings[0]?.allowPaidModels ?? false, monthlyBudgetCents: settings[0]?.monthlyBudgetCents ?? 0 };
}

/**
 * Budget reservations (concurrency-safe spending).
 *
 * Problem: budget checks read the ledger, then the provider call happens,
 * then the cost row lands — N concurrent calls all pass the check against
 * the same unspent budget and overshoot it. Fix: before calling a paid
 * model, atomically reserve an estimate inside a transaction that takes a
 * per-user advisory lock (serializing reservations per user), inserting a
 * ledger row with status "reserved". Enforcement aggregates count
 * settled successes PLUS fresh reservations as committed spend. On
 * completion the row is settled to the actual cost ("success") or
 * released at 0 ("error"). Rows abandoned by a killed call go stale after
 * RESERVATION_TTL_MS and stop counting (self-healing). The header ring
 * deliberately reports settled actuals only (getMonthlyUsageSummary).
 */
export const RESERVATION_TTL_MS = 300_000;

function reservationFreshCutoff(): Date {
  return new Date(Date.now() - RESERVATION_TTL_MS);
}

/** Ledger rows that count against the budget right now: settled successes
 *  this period plus not-yet-stale reservations. */
function committedSpendWhere(userId: string, monthStart: Date) {
  return and(
    eq(modelUsageLogs.userId, userId),
    gte(modelUsageLogs.createdAt, monthStart),
    or(
      eq(modelUsageLogs.status, "success"),
      and(eq(modelUsageLogs.status, "reserved"), gte(modelUsageLogs.createdAt, reservationFreshCutoff())),
    ),
  );
}

export interface BudgetReservation { id: string; reservedCents: number }

function budgetExhaustedMessage(provider: string, spentCents: number): string {
  return `${provider} budget is exhausted (spent $${(spentCents / 100).toFixed(2)}). Raise the budget in Settings or choose another model.`;
}

/**
 * Atomically reserve estimated spend for a paid call. Throws a clear
 * budget error (same wording as selection-time checks) when the monthly
 * or per-provider budget has no room — callers (engine) fall back to the
 * next candidate / free local model, exactly like a selection rejection.
 */
export async function reserveUsageBudget(userId: string, projectId: string | null, model: ModelDescriptor, messages: ChatMessage[]): Promise<BudgetReservation> {
  // One retry on transient DB errors (serialization failures under lock
  // contention, dropped connections): reservation is idempotent-safe to
  // re-attempt because a failed attempt rolls its insert back. Budget
  // rejections are deterministic and never retried.
  try {
    return await reserveUsageBudgetOnce(userId, projectId, model, messages);
  } catch (error) {
    const msg = error instanceof Error ? error.message : "";
    if (msg.includes("budget is exhausted") || msg.includes("Paid AI calls are blocked")) throw error;
    await new Promise((resolve) => setTimeout(resolve, 120));
    return reserveUsageBudgetOnce(userId, projectId, model, messages);
  }
}

async function reserveUsageBudgetOnce(userId: string, projectId: string | null, model: ModelDescriptor, messages: ChatMessage[]): Promise<BudgetReservation> {
  const status = await getProviderStatus(userId);
  if (!status.allowPaidModels || status.monthlyBudgetCents <= 0) {
    throw new Error("Paid AI calls are blocked. Enable paid usage and set a monthly budget in Settings first.");
  }
  const info = status.availability.find((p) => p.provider === model.provider);
  const providerBudget = info?.budgetCents || status.monthlyBudgetCents;
  const estInputTokens = Math.ceil(JSON.stringify(messages).length / 4);
  const estimate = estimateCostCents(model, estInputTokens, model.maxOutputTokens);

  const outcome = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'nexly-budget:' + userId}))`);
    const monthStart = currentMonthStart();
    const [all, prov] = await Promise.all([
      tx.select({ total: sql<number>`coalesce(sum(${modelUsageLogs.costCents}), 0)` }).from(modelUsageLogs).where(committedSpendWhere(userId, monthStart)),
      tx.select({ total: sql<number>`coalesce(sum(${modelUsageLogs.costCents}), 0)` }).from(modelUsageLogs).where(and(committedSpendWhere(userId, monthStart), eq(modelUsageLogs.provider, model.provider))),
    ]);
    const total = Number(all[0]?.total) || 0;
    const provTotal = Number(prov[0]?.total) || 0;
    if (total >= status.monthlyBudgetCents) return { ok: false as const, spent: total };
    if (provTotal >= providerBudget) return { ok: false as const, spent: provTotal };
    const remaining = Math.min(status.monthlyBudgetCents - total, providerBudget - provTotal);
    const reservedCents = Math.max(1, Math.min(estimate, remaining));
    const [row] = await tx.insert(modelUsageLogs).values({
      userId, projectId, provider: model.provider, model: model.id,
      inputTokens: 0, outputTokens: 0, costCents: reservedCents,
      status: "reserved", errorMessage: "budget reservation",
    }).returning({ id: modelUsageLogs.id });
    return { ok: true as const, id: row.id, reservedCents };
  });

  if (!outcome.ok) throw new Error(budgetExhaustedMessage(model.provider, outcome.spent));
  return { id: outcome.id, reservedCents: outcome.reservedCents };
}

/** Settle a reservation to its final state. Bookkeeping must never break
 *  the user-visible response, so failures are logged (id only, no content)
 *  and swallowed; a stale "reserved" row self-heals via the TTL. */
export async function settleBudgetReservation(id: string, values: { status: "success" | "error"; costCents: number; inputTokens: number; outputTokens: number; errorMessage?: string | null }): Promise<boolean> {
  try {
    const updated = await db.update(modelUsageLogs).set(values).where(eq(modelUsageLogs.id, id)).returning({ id: modelUsageLogs.id });
    return updated.length > 0;
  } catch {
    console.error("usage reservation settle failed", id);
    return false;
  }
}

/**
 * Monthly usage for the account header ring, aggregated server-side from
 * the usage ledger (settled successes only — failed calls are logged
 * with cost 0, in-flight reservations are not yet spend). The limit is
 * the user's configured monthly
 * budget; per-provider sub-budgets still gate individual providers.
 */
export async function getMonthlyUsageSummary(userId: string): Promise<UsageSummary> {
  const start = currentMonthStart();
  const [agg, settings] = await Promise.all([
    db.select({
      spent: sql<number>`coalesce(sum(${modelUsageLogs.costCents}), 0)`,
      requests: sql<number>`count(*)`,
      inTok: sql<number>`coalesce(sum(${modelUsageLogs.inputTokens}), 0)`,
      outTok: sql<number>`coalesce(sum(${modelUsageLogs.outputTokens}), 0)`,
    }).from(modelUsageLogs).where(and(eq(modelUsageLogs.userId, userId), eq(modelUsageLogs.status, "success"), gte(modelUsageLogs.createdAt, start))),
    db.select().from(userSettings).where(eq(userSettings.userId, userId)).limit(1),
  ]);
  const row = agg[0];
  return computeUsageSummary({
    spentCents: Number(row?.spent) || 0,
    budgetCents: settings[0]?.monthlyBudgetCents ?? 0,
    allowPaidModels: settings[0]?.allowPaidModels ?? false,
    requestCount: Number(row?.requests) || 0,
    inputTokens: Number(row?.inTok) || 0,
    outputTokens: Number(row?.outTok) || 0,
    periodStart: start.toISOString(),
    periodEnd: nextMonthStart(start).toISOString(),
  });
}

function estimateCostCents(model: ModelDescriptor, inputTokens: number, outputTokens: number): number {
  if (!model.paid) return 0;
  const usd = (inputTokens * model.inputCostPerMillionUsd + outputTokens * model.outputCostPerMillionUsd) / 1_000_000;
  return Math.max(1, Math.round(usd * 100));
}

export async function resolveApiKey(userId: string, provider: ProviderId): Promise<string | null> {
  const [row] = await db.select().from(providerCredentials).where(and(eq(providerCredentials.userId, userId), eq(providerCredentials.provider, provider))).limit(1);
  if (row?.apiKeyEncrypted) {
    if (!row.isEnabled) return null;
    return decryptSecret(row.apiKeyEncrypted);
  }
  return envKeyFor(provider) || null;
}

interface CircuitState { failures: number; cooldownUntil: number }
const circuitBreakers = new Map<string, CircuitState>();

export function getCircuitState(userId: string, modelId: string) {
  const state = circuitBreakers.get(`${userId}:${modelId}`);
  if (!state) return { open: false, failures: 0 };
  return { open: state.cooldownUntil > Date.now(), failures: state.failures, retryAfterSeconds: Math.max(0, Math.ceil((state.cooldownUntil - Date.now()) / 1000)) };
}

export function recordModelFailure(userId: string, modelId: string, hardFailure = false) {
  const key = `${userId}:${modelId}`;
  const current = circuitBreakers.get(key) || { failures: 0, cooldownUntil: 0 };
  current.failures += 1;
  // Hard failures (no credits / rejected key / model unavailable) are
  // deterministic: cool down immediately for the long window. Transient
  // failures keep the 3-strike, 120s behaviour.
  if (hardFailure) current.cooldownUntil = Date.now() + PROVIDER_HARD_FAILURE_COOLDOWN_MS;
  else if (current.failures >= 3) current.cooldownUntil = Date.now() + 120_000;
  circuitBreakers.set(key, current);
}

export function resetCircuitBreaker(userId: string, modelId: string) {
  circuitBreakers.delete(`${userId}:${modelId}`);
}

// --- F2/F3: body-aware provider error taxonomy + persistent cooldowns ---
// Credit exhaustion, rejected credentials, and unavailable models are
// deterministic: never retried as transient, and excluded (per user +
// model) for PROVIDER_HARD_FAILURE_COOLDOWN_MS. The DB-backed cooldown
// (derived from modelUsageLogs) survives serverless cold starts; the
// in-memory breaker above is only a fast path. Keyed by userId, so one
// user's failures can never disable another user's provider access.
export const PROVIDER_HARD_FAILURE_COOLDOWN_MS = 15 * 60_000;

export type ProviderErrorKind =
  | "credit_exhausted" | "auth_invalid" | "model_unavailable"
  | "rate_limited" | "server_error" | "timeout" | "unknown";

export const PROVIDER_ERROR_KIND_LABELS: Record<ProviderErrorKind, string> = {
  credit_exhausted: "insufficient credits",
  auth_invalid: "API key rejected",
  model_unavailable: "model unavailable for this account",
  rate_limited: "rate limited",
  server_error: "provider server error",
  timeout: "provider timeout",
  unknown: "provider error",
};

const PROVIDER_FAILURE_ADVICE: Record<ProviderErrorKind, string> = {
  credit_exhausted: "add credits to the provider account or select another model",
  auth_invalid: "check or replace the API key in Settings",
  model_unavailable: "select a different model for this provider",
  rate_limited: "wait a moment and retry",
  server_error: "temporarily unavailable — retry shortly",
  timeout: "temporarily unavailable — retry shortly",
  unknown: "see Provider errors in Settings",
};

export function classifyProviderError(provider: string, text: string): { kind: ProviderErrorKind; retryable: boolean } {
  const t = text.toLowerCase();
  if (/http 402|credit balance is too low|insufficient (balance|credit|funds|quota)|insufficient_quota|no credits remaining|payment required/.test(t))
    return { kind: "credit_exhausted", retryable: false };
  if (/http 404|model[^.]{0,60}(not found|no longer available|is unavailable)|not_found/.test(t))
    return { kind: "model_unavailable", retryable: false };
  if (/http 401|http 403|invalid api key|api key not valid|authentication fails|unauthorized|permission denied|api key expired/.test(t))
    return { kind: "auth_invalid", retryable: false };
  if (/http 429|rate.?limit|too many requests|resource_exhausted/.test(t))
    return { kind: "rate_limited", retryable: true };
  if (/timeout|timed out|operation was aborted|etimedout/.test(t))
    return { kind: "timeout", retryable: true };
  if (/http 5\d\d|fetch failed|econnreset|socket|service unavailable/.test(t))
    return { kind: "server_error", retryable: true };
  return { kind: "unknown", retryable: false };
}

export function isHardProviderFailure(kind: ProviderErrorKind): boolean {
  return kind === "credit_exhausted" || kind === "auth_invalid" || kind === "model_unavailable";
}

export interface ProviderFailureEntry { modelId: string; label: string; kind: ProviderErrorKind }

export function summarizeProviderFailures(failures: ProviderFailureEntry[]): string[] {
  return failures.map((f) => `${f.label}: ${PROVIDER_ERROR_KIND_LABELS[f.kind]} — ${PROVIDER_FAILURE_ADVICE[f.kind]}`);
}

// Latest usage-log row per model for this user decides cooldown: a hard
// error suppresses the model until the window passes; a later success
// (recovery) clears it immediately. Scoped strictly by userId.
async function getHardFailureCooldowns(userId: string): Promise<Map<string, { kind: ProviderErrorKind; untilMs: number }>> {
  const since = new Date(Date.now() - PROVIDER_HARD_FAILURE_COOLDOWN_MS);
  const rows = await db.select({ provider: modelUsageLogs.provider, model: modelUsageLogs.model, status: modelUsageLogs.status, errorMessage: modelUsageLogs.errorMessage, createdAt: modelUsageLogs.createdAt })
    .from(modelUsageLogs)
    .where(and(eq(modelUsageLogs.userId, userId), gte(modelUsageLogs.createdAt, since)))
    .orderBy(desc(modelUsageLogs.createdAt))
    .limit(200);
  const cooldowns = new Map<string, { kind: ProviderErrorKind; untilMs: number }>();
  const seen = new Set<string>();
  for (const row of rows) {
    if (seen.has(row.model)) continue;
    seen.add(row.model);
    if (row.status !== "error" || !row.errorMessage) continue;
    const tagged = row.errorMessage.match(/^\[([a-z_]+)\]/)?.[1] as ProviderErrorKind | undefined;
    const kind = tagged && tagged in PROVIDER_ERROR_KIND_LABELS
      ? tagged
      : classifyProviderError(row.provider, row.errorMessage).kind;
    if (isHardProviderFailure(kind)) {
      cooldowns.set(row.model, { kind, untilMs: new Date(row.createdAt).getTime() + PROVIDER_HARD_FAILURE_COOLDOWN_MS });
    }
  }
  return cooldowns;
}

export async function selectEligibleModels(userId: string, preference: string, taskComplexity: number): Promise<{ candidates: ModelDescriptor[]; reason?: string }> {
  const status = await getProviderStatus(userId);
  const hardCooldowns = await getHardFailureCooldowns(userId);
  const [local, ...paidModels] = MODEL_REGISTRY;
  const paidAuthorized = status.allowPaidModels && status.monthlyBudgetCents > 0;
  const availableConfigured = paidModels.filter((model) => {
    const info = status.availability.find((item) => item.provider === model.provider);
    const circuit = getCircuitState(userId, model.id);
    return Boolean(info?.configured && info.enabled && !circuit.open && !hardCooldowns.has(model.id));
  });

  if (preference === "local") return { candidates: [local] };
  if (preference && preference !== "auto") {
    const requested = MODEL_REGISTRY.find((m) => m.provider === preference || m.id === preference);
    if (!requested) return { candidates: [], reason: `Unknown model preference: ${preference}` };
    if (requested.provider === "local") return { candidates: [requested] };
    const info = status.availability.find((item) => item.provider === requested.provider);
    if (!info?.configured || !info.enabled) return { candidates: [], reason: `${requested.provider} is not configured or is disabled. Enable it in Settings.` };
    if (!paidAuthorized) return { candidates: [], reason: `Paid AI calls are blocked. Enable paid usage and set a monthly budget in Settings first.` };
    const providerBudget = info.budgetCents || status.monthlyBudgetCents;
    if (info.spentCents >= status.monthlyBudgetCents || info.spentCents >= providerBudget) return { candidates: [], reason: `${requested.provider} budget is exhausted (spent $${(info.spentCents / 100).toFixed(2)}). Raise the budget in Settings or choose another model.` };
    const cooldown = hardCooldowns.get(requested.id);
    if (cooldown) return { candidates: [], reason: `${requested.id} is temporarily unavailable (${PROVIDER_ERROR_KIND_LABELS[cooldown.kind]}) after a provider failure. Retry in a few minutes or choose another model.` };
    if (getCircuitState(userId, requested.id).open) return { candidates: [], reason: `${requested.id} circuit breaker is temporarily open after repeated provider failures.` };
    const [specific] = MODEL_REGISTRY.filter((m) => m.provider === requested.provider);
    return { candidates: requested.id === specific.id ? [requested] : [requested, ...availableConfigured.filter((m) => m.provider !== requested.provider), local] };
  }

  if (!paidAuthorized || availableConfigured.length === 0) {
    return {
      candidates: [local],
      reason: paidAuthorized && availableConfigured.length === 0 ? "No external provider credentials are configured; using the deterministic local architect." : undefined,
    };
  }

  const weighted = availableConfigured
    .filter((model) => {
      const info = status.availability.find((item) => item.provider === model.provider);
      const providerSpent = info?.spentCents ?? 0;
      const providerBudget = info?.budgetCents || status.monthlyBudgetCents;
      return providerSpent < status.monthlyBudgetCents && providerSpent < providerBudget;
    })
    .sort((a, b) => {
      const scoreA = a.codingScore * (taskComplexity / 10 + 0.5) + a.reasoningScore * 0.4 + a.contextWindow / 1_000_000 - a.inputCostPerMillionUsd * 0.28;
      const scoreB = b.codingScore * (taskComplexity / 10 + 0.5) + b.reasoningScore * 0.4 + b.contextWindow / 1_000_000 - b.inputCostPerMillionUsd * 0.28;
      return scoreB - scoreA;
    });
  return { candidates: [...weighted, local] };
}

// Images ride along as message attachments (content stays a string).
// Vision-capable models receive native image parts; other models get
// the text plus an honest note that the image was not processed —
// attachment claims must never overstate what the model saw.
function imageNote(m: ChatMessage): string {
  const names = (m.images || []).map((i) => i.name || "image").join(", ");
  return `\n[Attached image(s): ${names}. This model cannot view images, so the image content was not processed. Suggest a vision-capable model (OpenAI, Anthropic, or Gemini) for image analysis.]`;
}

function openAIContent(m: ChatMessage, model: ModelDescriptor): unknown {
  if (!m.images?.length) return m.content;
  if (!model.supportsVision) return m.content + imageNote(m);
  return [
    { type: "text", text: m.content },
    ...m.images.map((img) => ({ type: "image_url", image_url: { url: `data:${img.mediaType};base64,${img.data}`, detail: "high" } })),
  ];
}

/** Fetch signal combining the per-call 90s timeout with the caller's
 *  abort signal (client disconnect / Stop button), so an abandoned
 *  request stops burning provider spend immediately instead of running
 *  to the timeout. */
function fetchSignal(external?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(90_000);
  if (!external) return timeout;
  const anyFn = (AbortSignal as { any?: (signals: AbortSignal[]) => AbortSignal }).any;
  return anyFn ? anyFn([timeout, external]) : external;
}

async function callOpenAICompatible(model: ModelDescriptor, apiKey: string, messages: ChatMessage[], toolDefs: typeof AGENT_TOOL_DEFINITIONS, onDelta?: (chunk: string) => void | Promise<void>, externalSignal?: AbortSignal): Promise<ProviderResponse> {
  const baseUrl = (model.provider === "deepseek" ? process.env.NEXLY_DEEPSEEK_BASE_URL || "https://api.deepseek.com/v1" : process.env.NEXLY_OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, "");
  const tools = toolDefs.length ? toolDefs.map((tool) => ({ type: "function" as const, function: { name: tool.name, description: tool.description, parameters: tool.parameters } })) : undefined;
  const requestBody: Record<string, unknown> = {
    model: model.id,
    messages: messages.map((m) => {
      const { role, content, toolCallId, toolCalls } = m;
      return role === "tool" ? { role, content, tool_call_id: toolCallId } : role === "assistant" && toolCalls ? { role, content, tool_calls: toolCalls.map((tc) => ({ id: tc.id, type: "function", function: { name: tc.name, arguments: JSON.stringify(tc.arguments) } })) } : { role, content: openAIContent(m, model) };
    }),
    temperature: 0.2,
    max_tokens: model.maxOutputTokens,
    stream: Boolean(onDelta),
  };
  if (tools) { requestBody.tools = tools; requestBody.tool_choice = "auto"; }
  if (onDelta) requestBody.stream_options = { include_usage: true };
  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify(requestBody),
    signal: fetchSignal(externalSignal),
  });
  if (!response.ok) throw new Error(`${model.provider.toUpperCase()} HTTP ${response.status}: ${(await response.text()).slice(0, 350)}`);
  if (response.headers.get("content-type")?.includes("text/event-stream")) {
    const reader = response.body?.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let content = "";
    const toolCalls = new Map<number, { id: string; name: string; arguments: string }>();
    let usage = { prompt_tokens: 0, completion_tokens: 0 };
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      for (const line of lines) {
        if (!line.startsWith("data: ")) continue;
        const payload = line.slice(6);
        if (payload === "[DONE]") continue;
        try {
          const parsed = JSON.parse(payload);
          if (parsed.usage) usage = parsed.usage;
          const delta = parsed.choices?.[0]?.delta;
          if (delta?.content) { content += delta.content; if (onDelta) await onDelta(delta.content); }
          for (const call of delta?.tool_calls || []) {
            const current = toolCalls.get(call.index) || { id: call.id || `call_${call.index}`, name: "", arguments: "" };
            current.id = call.id || current.id;
            current.name += call.function?.name || "";
            current.arguments += call.function?.arguments || "";
            toolCalls.set(call.index, current);
          }
        } catch { /* partial SSE chunk */ }
      }
    }
    return {
      text: content,
      toolCalls: [...toolCalls.values()].map((c) => ({ id: c.id, name: c.name, arguments: safeJsonParse(c.arguments) })),
      inputTokens: usage.prompt_tokens,
      outputTokens: usage.completion_tokens,
    };
  }
  const data = await response.json();
  const choice = data.choices?.[0];
  const content = choice?.message?.content || "";
  if (content && onDelta) await onDelta(content);
  return {
    text: content,
    toolCalls: (choice?.message?.tool_calls || []).map((call: { id: string; function: { name: string; arguments: string } }) => ({ id: call.id, name: call.function.name, arguments: safeJsonParse(call.function.arguments) })),
    inputTokens: data.usage?.prompt_tokens || Math.ceil(JSON.stringify(messages).length / 4),
    outputTokens: data.usage?.completion_tokens || Math.ceil(content.length / 4),
  };
}

async function callAnthropic(model: ModelDescriptor, apiKey: string, messages: ChatMessage[], toolDefs: typeof AGENT_TOOL_DEFINITIONS, onDelta?: (chunk: string) => void | Promise<void>, externalSignal?: AbortSignal): Promise<ProviderResponse> {
  const system = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
  const conversation = messages.filter((m) => m.role !== "system").map((m) => {
    if (m.role === "tool") return { role: "user", content: [{ type: "tool_result", tool_use_id: m.toolCallId, content: m.content }] };
    if (m.role === "assistant" && m.toolCalls) return { role: "assistant", content: [{ type: "text", text: m.content || "Working" }, ...m.toolCalls.map((c) => ({ type: "tool_use", id: c.id, name: c.name, input: c.arguments }))] };
    if (m.images?.length && model.supportsVision) return { role: m.role, content: [{ type: "text", text: m.content }, ...m.images.map((img) => ({ type: "image", source: { type: "base64", media_type: img.mediaType, data: img.data } }))] };
    if (m.images?.length) return { role: m.role, content: m.content + imageNote(m) };
    return { role: m.role, content: m.content };
  });
  const anthropicBase = (process.env.NEXLY_ANTHROPIC_BASE_URL || "https://api.anthropic.com").replace(/\/+$/, "");
  const response = await fetch(`${anthropicBase}/v1/messages`, {
    method: "POST",
    headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", "Content-Type": "application/json" },
    body: JSON.stringify({ model: model.id, max_tokens: model.maxOutputTokens, temperature: 0.2, system, messages: conversation, ...(toolDefs.length ? { tools: toolDefs.map((tool) => ({ name: tool.name, description: tool.description, input_schema: tool.parameters })) } : {}), stream: Boolean(onDelta) }),
    signal: fetchSignal(externalSignal),
  });
  if (!response.ok) throw new Error(`Anthropic HTTP ${response.status}: ${(await response.text()).slice(0, 350)}`);
  if (response.headers.get("content-type")?.includes("text/event-stream")) {
    const reader = response.body?.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let content = "";
    const calls = new Map<number, { id: string; name: string; json: string }>();
    let inputTokens = 0;
    let outputTokens = 0;
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      for (const line of lines) {
        if (!line.startsWith("data: ")) continue;
        try {
          const event = JSON.parse(line.slice(6));
          if (event.type === "message_start") inputTokens = event.message?.usage?.input_tokens || 0;
          if (event.type === "message_delta") outputTokens = event.usage?.output_tokens || 0;
          if (event.type === "content_block_start" && event.content_block?.type === "tool_use") calls.set(event.index, { id: event.content_block.id, name: event.content_block.name, json: "" });
          if (event.type === "content_block_delta") {
            if (event.delta?.type === "text_delta") { content += event.delta.text; if (onDelta) await onDelta(event.delta.text); }
            if (event.delta?.type === "input_json_delta" && calls.has(event.index)) calls.get(event.index)!.json += event.delta.partial_json || "";
          }
        } catch { /* partial chunk */ }
      }
    }
    return { text: content, toolCalls: [...calls.values()].map((c) => ({ id: c.id, name: c.name, arguments: safeJsonParse(c.json) })), inputTokens, outputTokens };
  }
  const data = await response.json();
  const contentBlocks = data.content || [];
  const text = contentBlocks.filter((b: { type: string }) => b.type === "text").map((b: { text: string }) => b.text).join("\n");
  if (text && onDelta) await onDelta(text);
  return {
    text,
    toolCalls: contentBlocks.filter((b: { type: string }) => b.type === "tool_use").map((b: { id: string; name: string; input: Record<string, unknown> }) => ({ id: b.id, name: b.name, arguments: b.input })),
    inputTokens: data.usage?.input_tokens || 0,
    outputTokens: data.usage?.output_tokens || 0,
  };
}

async function callGemini(model: ModelDescriptor, apiKey: string, messages: ChatMessage[], toolDefs: typeof AGENT_TOOL_DEFINITIONS, onDelta?: (chunk: string) => void | Promise<void>, externalSignal?: AbortSignal): Promise<ProviderResponse> {
  const system = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
  const callNameById = new Map<string, string>();
  for (const m of messages) for (const tc of m.toolCalls || []) callNameById.set(tc.id, tc.name);
  const contents = messages.filter((m) => m.role !== "system").map((m) => {
    if (m.role === "tool") return { role: "user", parts: [{ functionResponse: { name: m.toolName || callNameById.get(m.toolCallId || "") || "tool", response: { output: m.content.slice(0, 12000) } } }] };
    if (m.role === "assistant" && m.toolCalls) return { role: "model", parts: [...(m.content ? [{ text: m.content }] : []), ...m.toolCalls.map((tc) => ({ functionCall: { name: tc.name, args: tc.arguments }, ...(tc.thoughtSignature ? { thoughtSignature: tc.thoughtSignature } : {}) }))] };
    const geminiText = m.images?.length && !model.supportsVision ? m.content + imageNote(m) : m.content;
    return { role: m.role === "assistant" ? "model" : "user", parts: [{ text: geminiText }, ...(m.images?.length && model.supportsVision ? m.images.map((img) => ({ inlineData: { mimeType: img.mediaType, data: img.data } })) : [])] };
  });
  const geminiBase = (process.env.NEXLY_GEMINI_BASE_URL || "https://generativelanguage.googleapis.com").replace(/\/+$/, "");
  const requestBody = JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents, ...(toolDefs.length ? { tools: [{ functionDeclarations: toolDefs.map((tool) => ({ name: tool.name, description: tool.description, parameters: { ...tool.parameters, type: "OBJECT" } })) }] } : {}), generationConfig: { temperature: 0.2, maxOutputTokens: model.maxOutputTokens } });
  const streamAction = onDelta ? ":streamGenerateContent?alt=sse" : ":generateContent";
  const response = await fetch(`${geminiBase}/v1beta/models/${model.id}${streamAction}${streamAction.includes("?") ? "&" : "?"}key=${encodeURIComponent(apiKey)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: requestBody,
    signal: fetchSignal(externalSignal),
  });
  if (!response.ok) throw new Error(`Gemini HTTP ${response.status}: ${(await response.text()).slice(0, 350)}`);
  if (response.headers.get("content-type")?.includes("text/event-stream") && response.body) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let streamedText = "";
    let inputTokens = 0;
    let outputTokens = 0;
    const calls: Array<{ name: string; args: Record<string, unknown>; thoughtSignature?: string }> = [];
    const seenCalls = new Set<string>();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        try {
          const chunk = JSON.parse(line.slice(5).trim());
          if (chunk.usageMetadata) { inputTokens = chunk.usageMetadata.promptTokenCount || inputTokens; outputTokens = chunk.usageMetadata.candidatesTokenCount || outputTokens; }
          for (const part of chunk.candidates?.[0]?.content?.parts || []) {
            if (part.text) { streamedText += part.text; if (onDelta) await onDelta(part.text); }
            if (part.functionCall) {
              const key = `${part.functionCall.name}:${JSON.stringify(part.functionCall.args || {})}`;
              if (!seenCalls.has(key)) { seenCalls.add(key); calls.push({ name: part.functionCall.name, args: part.functionCall.args || {}, thoughtSignature: part.thoughtSignature }); }
            }
          }
        } catch { /* partial SSE chunk */ }
      }
    }
    return {
      text: streamedText,
      toolCalls: calls.map((c, i) => ({ id: `${c.name}-${i}`, name: c.name, arguments: c.args, ...(c.thoughtSignature ? { thoughtSignature: c.thoughtSignature } : {}) })),
      inputTokens,
      outputTokens,
    };
  }
  const data = await response.json();
  const parts = data.candidates?.[0]?.content?.parts || [];
  const text = parts.filter((p: { text?: string }) => p.text).map((p: { text: string }) => p.text).join("\n");
  if (text && onDelta) await onDelta(text);
  return {
    text,
    toolCalls: parts.filter((p: { functionCall?: { name: string; args: Record<string, unknown> }; thoughtSignature?: string }) => p.functionCall).map((p: { functionCall: { name: string; args: Record<string, unknown> }; thoughtSignature?: string }, i: number) => ({ id: p.functionCall.name + "-" + i, name: p.functionCall.name, arguments: p.functionCall.args || {}, ...(p.thoughtSignature ? { thoughtSignature: p.thoughtSignature } : {}) })),
    inputTokens: data.usageMetadata?.promptTokenCount || 0,
    outputTokens: data.usageMetadata?.candidatesTokenCount || 0,
  };
}

function safeJsonParse(raw: string): Record<string, unknown> {
  try { return JSON.parse(raw); } catch { return { raw }; }
}

export async function invokeModel(userId: string, projectId: string | null, model: ModelDescriptor, messages: ChatMessage[], toolDefs: typeof AGENT_TOOL_DEFINITIONS = [], onDelta?: (chunk: string) => void | Promise<void>, signal?: AbortSignal): Promise<ProviderResponse> {
  if (model.provider === "local") {
    const lastUser = [...messages].reverse().find((m) => m.role === "user")?.content || "";
    return { text: lastUser, toolCalls: [], inputTokens: 0, outputTokens: 0 };
  }
  const apiKey = await resolveApiKey(userId, model.provider);
  if (!apiKey) throw new Error(`${model.provider} API key not configured`);
  // Atomic budget reservation: concurrent calls serialize here instead of
  // all passing a stale read of the ledger. Throws a clear budget error
  // (engine falls back to the next candidate / free local model).
  const reservation = await reserveUsageBudget(userId, projectId, model, messages);
  let lastError: unknown;
  let failureKind: ProviderErrorKind = "unknown";
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const result = model.provider === "anthropic" ? await callAnthropic(model, apiKey, messages, toolDefs, onDelta, signal)
        : model.provider === "gemini" ? await callGemini(model, apiKey, messages, toolDefs, onDelta, signal)
        : await callOpenAICompatible(model, apiKey, messages, toolDefs, onDelta, signal);
      resetCircuitBreaker(userId, model.id);
      const costCents = estimateCostCents(model, result.inputTokens, result.outputTokens);
      const settled = await settleBudgetReservation(reservation.id, { status: "success", costCents, inputTokens: result.inputTokens, outputTokens: result.outputTokens, errorMessage: null });
      if (!settled) {
        // Reservation row vanished (should not happen) — record actuals directly.
        await db.insert(modelUsageLogs).values({ userId, projectId, provider: model.provider, model: model.id, inputTokens: result.inputTokens, outputTokens: result.outputTokens, costCents, status: "success" });
      }
      const [credential] = await db.select().from(providerCredentials).where(and(eq(providerCredentials.userId, userId), eq(providerCredentials.provider, model.provider))).limit(1);
      if (credential) await db.update(providerCredentials).set({ spentCents: credential.spentCents + costCents, lastUsedAt: new Date(), lastError: null }).where(eq(providerCredentials.id, credential.id));
      return result;
    } catch (error) {
      lastError = error;
      const text = error instanceof Error ? error.message : String(error);
      const classified = classifyProviderError(model.provider, text);
      failureKind = classified.kind;
      await db.insert(modelUsageLogs).values({ userId, projectId, provider: model.provider, model: model.id, inputTokens: 0, outputTokens: 0, costCents: 0, status: "error", errorMessage: `[${classified.kind}] ${text}`.slice(0, 400) });
      const [credential] = await db.select().from(providerCredentials).where(and(eq(providerCredentials.userId, userId), eq(providerCredentials.provider, model.provider))).limit(1);
      if (credential) await db.update(providerCredentials).set({ lastError: `[${classified.kind}] ${text}`.slice(0, 300) }).where(eq(providerCredentials.id, credential.id));
      if (signal?.aborted || !classified.retryable || attempt === 1) break;
      await new Promise((resolve) => setTimeout(resolve, 750 * (attempt + 1)));
    }
  }
  // Release the reservation at zero cost: failed calls are never billed.
  await settleBudgetReservation(reservation.id, {
    status: "error", costCents: 0, inputTokens: 0, outputTokens: 0,
    errorMessage: `[${failureKind}] reservation released after provider failure`,
  });
  recordModelFailure(userId, model.id, isHardProviderFailure(failureKind));
  const failure = new Error(lastError instanceof Error ? lastError.message : "Model provider failed") as Error & { providerErrorKind?: ProviderErrorKind };
  failure.providerErrorKind = failureKind;
  throw failure;
}
