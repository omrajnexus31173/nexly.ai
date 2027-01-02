/**
 * Owner-only beta metrics — computed from existing tables only
 * (users, conversations, model_usage_logs, project_messages, audit_logs).
 *
 * Access rule: the route calling this must first verify the session user
 * is on the `NEXLY_OWNER_EMAILS` server env allowlist (see beta-access).
 * This module never reads API keys, message content, or feedback text —
 * only counts, timestamps, model/provider names, and feedback categories.
 *
 * Metric definitions (also returned in the payload):
 * - registeredUsers: rows in `users` (all-time), plus registrations in
 *   the last 7 / 30 days by `users.created_at`.
 * - activeUsers: DISTINCT users with ≥1 successful AI request
 *   (model_usage_logs.status = 'success') in the window.
 * - aiRequests: successful / failed rows in model_usage_logs (30d).
 * - modelDistribution: successful requests grouped by model (30d).
 * - attachmentMessages: user messages whose metadata includes an
 *   `attachments` entry (30d) — i.e. messages sent with files attached.
 * - providerFailures: failed ledger rows (30d) grouped by provider and
 *   by the bracketed error kind recorded at failure time (e.g. [rate_limit]).
 * - uploadRejections: files rejected by attachment validation, recorded
 *   as `attachments.rejected` audit events since instrumentation landed;
 *   earlier rejections were shown to the user but not recorded, so this
 *   metric starts at zero-history and is exact going forward.
 * - feedback: `user_feedback` audit events (30d), by category. Feedback
 *   message text/excerpts are never read here — counts only.
 */
import { and, count, desc, eq, gte, sql } from "drizzle-orm";
import { db } from "@/db";
import { auditLogs, conversations, modelUsageLogs, projectMessages, users } from "@/db/schema";

export interface BetaMetrics {
  generatedAt: string;
  definitions: Record<string, string>;
  registeredUsers: { total: number; last7d: number; last30d: number };
  activeUsers: { last1d: number; last7d: number; last30d: number };
  conversations: { total: number };
  aiRequests30d: { success: number; failed: number };
  modelDistribution30d: Array<{ model: string; requests: number }>;
  attachmentMessages30d: number;
  providerFailures30d: Array<{ provider: string; kind: string; count: number }>;
  uploadRejections30d: number;
  feedback30d: { total: number; byCategory: Record<string, number> };
}

export interface BetaMetricsRaw {
  totalUsers: number;
  registrations7d: number;
  registrations30d: number;
  active1d: number;
  active7d: number;
  active30d: number;
  totalConversations: number;
  success30d: number;
  failed30d: number;
  modelDistribution: Array<{ model: string; requests: number }>;
  attachmentMessages30d: number;
  /** Raw error strings (kind prefix parsed in JS); counts capped by caller limit. */
  failureErrors: Array<{ provider: string; errorMessage: string | null }>;
  /** Sum of per-event rejected-file counts is computed by caller from details. */
  uploadRejectionEvents: Array<{ details: Record<string, unknown> }>;
  feedbackEvents: Array<{ details: Record<string, unknown> }>;
}

export const BETA_METRICS_DEFINITIONS: Record<string, string> = {
  registeredUsers: "Rows in users; 7d/30d windows use users.created_at.",
  activeUsers: "Distinct users with at least one successful AI request (model_usage_logs status='success') in the window.",
  conversations: "Total rows in conversations (all-time).",
  aiRequests30d: "model_usage_logs rows in the last 30 days, split by status success/error. Failed calls are never billed.",
  modelDistribution30d: "Successful requests grouped by model, last 30 days.",
  attachmentMessages30d: "User messages (role='user') whose metadata includes attachments, last 30 days.",
  providerFailures30d: "Failed ledger rows grouped by provider and the bracketed error kind recorded at failure time, last 30 days.",
  uploadRejections30d: "Files rejected by attachment validation (attachments.rejected audit events), last 30 days. Instrumentation landed with the beta; earlier rejections were not recorded.",
  feedback30d: "user_feedback audit events, last 30 days, by category. Message text is never included in metrics.",
};

function failureKind(errorMessage: string | null): string {
  const match = /^\[([a-z_]+)\]/.exec(errorMessage || "");
  return match ? match[1] : "unknown";
}

export function computeBetaMetrics(raw: BetaMetricsRaw, generatedAt = new Date()): BetaMetrics {
  const failureMap = new Map<string, number>();
  for (const f of raw.failureErrors) {
    const key = `${f.provider}|${failureKind(f.errorMessage)}`;
    failureMap.set(key, (failureMap.get(key) || 0) + 1);
  }
  const providerFailures30d = [...failureMap.entries()]
    .map(([key, count]) => {
      const [provider, kind] = key.split("|");
      return { provider, kind, count };
    })
    .sort((a, b) => b.count - a.count);

  const uploadRejections30d = raw.uploadRejectionEvents.reduce((sum, e) => {
    const n = Number(e.details?.count);
    return sum + (Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);
  }, 0);

  const byCategory: Record<string, number> = {};
  for (const e of raw.feedbackEvents) {
    const cat = typeof e.details?.category === "string" ? e.details.category : "unknown";
    byCategory[cat] = (byCategory[cat] || 0) + 1;
  }

  return {
    generatedAt: generatedAt.toISOString(),
    definitions: BETA_METRICS_DEFINITIONS,
    registeredUsers: { total: raw.totalUsers, last7d: raw.registrations7d, last30d: raw.registrations30d },
    activeUsers: { last1d: raw.active1d, last7d: raw.active7d, last30d: raw.active30d },
    conversations: { total: raw.totalConversations },
    aiRequests30d: { success: raw.success30d, failed: raw.failed30d },
    modelDistribution30d: [...raw.modelDistribution].sort((a, b) => b.requests - a.requests),
    attachmentMessages30d: raw.attachmentMessages30d,
    providerFailures30d,
    uploadRejections30d,
    feedback30d: { total: raw.feedbackEvents.length, byCategory },
  };
}

function daysAgo(days: number): Date {
  return new Date(Date.now() - days * 86_400_000);
}

export async function fetchBetaMetrics(): Promise<BetaMetrics> {
  const d1 = daysAgo(1), d7 = daysAgo(7), d30 = daysAgo(30);
  const countWhere = async (table: typeof users | typeof conversations | typeof modelUsageLogs, where?: ReturnType<typeof and>) =>
    Number((await db.select({ n: count() }).from(table).where(where))[0]?.n || 0);

  const [totalUsers, reg7, reg30, convCount] = await Promise.all([
    countWhere(users),
    countWhere(users, gte(users.createdAt, d7)),
    countWhere(users, gte(users.createdAt, d30)),
    countWhere(conversations),
  ]);

  const activeSince = async (since: Date) => {
    const rows = await db.select({ n: sql<number>`count(distinct ${modelUsageLogs.userId})` })
      .from(modelUsageLogs)
      .where(and(eq(modelUsageLogs.status, "success"), gte(modelUsageLogs.createdAt, since)));
    return Number(rows[0]?.n || 0);
  };

  const [active1d, active7d, active30d, success30, failed30, modelDist, attachMsgs, failureRows, uploadEvents, feedbackEvents] = await Promise.all([
    activeSince(d1),
    activeSince(d7),
    activeSince(d30),
    countWhere(modelUsageLogs, and(eq(modelUsageLogs.status, "success"), gte(modelUsageLogs.createdAt, d30))),
    countWhere(modelUsageLogs, and(eq(modelUsageLogs.status, "error"), gte(modelUsageLogs.createdAt, d30))),
    db.select({ model: modelUsageLogs.model, requests: count() })
      .from(modelUsageLogs)
      .where(and(eq(modelUsageLogs.status, "success"), gte(modelUsageLogs.createdAt, d30)))
      .groupBy(modelUsageLogs.model),
    db.select({ n: count() }).from(projectMessages)
      .where(and(eq(projectMessages.role, "user"), gte(projectMessages.createdAt, d30), sql`${projectMessages.metadata} ? 'attachments'`)),
    db.select({ provider: modelUsageLogs.provider, errorMessage: modelUsageLogs.errorMessage })
      .from(modelUsageLogs)
      .where(and(eq(modelUsageLogs.status, "error"), gte(modelUsageLogs.createdAt, d30)))
      .orderBy(desc(modelUsageLogs.createdAt))
      .limit(1000),
    db.select({ details: auditLogs.details }).from(auditLogs)
      .where(and(eq(auditLogs.action, "attachments.rejected"), gte(auditLogs.createdAt, d30)))
      .limit(1000),
    db.select({ details: auditLogs.details }).from(auditLogs)
      .where(and(eq(auditLogs.action, "user_feedback"), gte(auditLogs.createdAt, d30)))
      .limit(1000),
  ]);

  return computeBetaMetrics({
    totalUsers,
    registrations7d: reg7,
    registrations30d: reg30,
    active1d,
    active7d,
    active30d,
    totalConversations: convCount,
    success30d: success30,
    failed30d: failed30,
    modelDistribution: modelDist.map((r) => ({ model: r.model, requests: Number(r.requests) || 0 })),
    attachmentMessages30d: Number(attachMsgs[0]?.n || 0),
    failureErrors: failureRows,
    uploadRejectionEvents: uploadEvents,
    feedbackEvents,
  });
}
