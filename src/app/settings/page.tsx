import { redirect } from "next/navigation";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { auditLogs, integrations, modelUsageLogs, providerCredentials } from "@/db/schema";
import { ensureUserSettings, getCurrentUser, sanitizeUser } from "@/lib/auth";
import { getProviderStatus } from "@/lib/ai/providers";
import { getGithubIntegration, isGithubOauthConfigured } from "@/lib/integrations/github";
import { getVercelIntegration, isVercelOauthConfigured } from "@/lib/integrations/vercel";
import { SettingsClient } from "@/components/SettingsClient";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/auth?next=/settings");
  const [settings, providers, usage, audits, github, vercel, supabase, credentials] = await Promise.all([
    ensureUserSettings(user.id),
    getProviderStatus(user.id),
    db.select().from(modelUsageLogs).where(eq(modelUsageLogs.userId, user.id)).orderBy(desc(modelUsageLogs.createdAt)).limit(40),
    db.select().from(auditLogs).where(eq(auditLogs.userId, user.id)).orderBy(desc(auditLogs.createdAt)).limit(30),
    getGithubIntegration(user.id),
    getVercelIntegration(user.id),
    db.select().from(integrations).where(eq(integrations.userId, user.id)),
    db.select({ provider: providerCredentials.provider, lastError: providerCredentials.lastError, spentCents: providerCredentials.spentCents, budgetCents: providerCredentials.budgetCents }).from(providerCredentials).where(eq(providerCredentials.userId, user.id)),
  ]);
  const { MODEL_REGISTRY } = await import("@/lib/ai/providers");
  return <SettingsClient initial={{ user: sanitizeUser(user), settings, models: MODEL_REGISTRY, providers, github: { connected: Boolean(github), username: github?.username || null, oauthConfigured: isGithubOauthConfigured() }, vercel: { connected: Boolean(vercel), username: vercel?.username || null, oauthConfigured: isVercelOauthConfigured() }, supabase: { primaryDatabaseReady: true, rlsMigration: "src/db/0001_rls.sql", externalConnected: supabase.some((s) => s.provider === "supabase") }, usage: usage.map((u) => ({ id: u.id, provider: u.provider, model: u.model, inputTokens: u.inputTokens, outputTokens: u.outputTokens, costCents: u.costCents, status: u.status, fallbackFrom: u.fallbackFrom, errorMessage: u.errorMessage, createdAt: u.createdAt.toISOString() })), audits: audits.map((a) => ({ id: a.id, action: a.action, createdAt: a.createdAt.toISOString() })), providerErrors: credentials.filter((c) => c.lastError) }} />;
}
