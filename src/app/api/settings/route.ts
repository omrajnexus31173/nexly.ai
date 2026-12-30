import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { auditLogs, integrations, modelUsageLogs, projects, providerCredentials, userSettings, users } from "@/db/schema";
import { getProviderStatus, MODEL_REGISTRY } from "@/lib/ai/providers";
import { ensureUserSettings, requireApiUser, sanitizeUser } from "@/lib/auth";
import { getGithubIntegration, isGithubOauthConfigured } from "@/lib/integrations/github";
import { getVercelIntegration, isVercelOauthConfigured } from "@/lib/integrations/vercel";
import { apiErrorResponse, recordAudit } from "@/lib/security";

export async function GET() {
  try {
    const user = await requireApiUser();
    const [settings, providers, usage, audits, github, vercel, supabase, projectRows, credentials] = await Promise.all([
      ensureUserSettings(user.id),
      getProviderStatus(user.id),
      db.select().from(modelUsageLogs).where(eq(modelUsageLogs.userId, user.id)).orderBy(desc(modelUsageLogs.createdAt)).limit(40),
      db.select().from(auditLogs).where(eq(auditLogs.userId, user.id)).orderBy(desc(auditLogs.createdAt)).limit(30),
      getGithubIntegration(user.id),
      getVercelIntegration(user.id),
      db.select().from(integrations).where(eq(integrations.userId, user.id)),
      db.select({ id: projects.id, name: projects.name }).from(projects).where(eq(projects.userId, user.id)),
      db.select({ provider: providerCredentials.provider, lastError: providerCredentials.lastError, spentCents: providerCredentials.spentCents, budgetCents: providerCredentials.budgetCents }).from(providerCredentials).where(eq(providerCredentials.userId, user.id)),
    ]);
    return Response.json({
      user: sanitizeUser(user),
      settings,
      models: MODEL_REGISTRY.map((m) => ({ id: m.id, label: m.label, provider: m.provider, codingScore: m.codingScore, reasoningScore: m.reasoningScore, contextWindow: m.contextWindow, supportsTools: m.supportsTools, supportsStreaming: m.supportsStreaming, paid: m.paid, inputCostPerMillionUsd: m.inputCostPerMillionUsd, outputCostPerMillionUsd: m.outputCostPerMillionUsd })),
      providers,
      github: { connected: Boolean(github), username: github?.username || null, oauthConfigured: isGithubOauthConfigured() },
      vercel: { connected: Boolean(vercel), username: vercel?.username || null, oauthConfigured: isVercelOauthConfigured() },
      supabase: { primaryDatabaseReady: true, rlsMigration: "src/db/0001_rls.sql", externalConnected: supabase.some((item) => item.provider === "supabase") },
      usage,
      audits,
      projects: projectRows,
      providerErrors: credentials.filter((c) => c.lastError),
    });
  } catch (error) { return apiErrorResponse(error); }
}

export async function PATCH(request: Request) {
  try {
    const user = await requireApiUser();
    const body = await request.json();
    if (typeof body.name === "string" && body.name.trim().length >= 2) {
      await db.update(users).set({ name: body.name.trim().slice(0, 80), updatedAt: new Date() }).where(eq(users.id, user.id));
    }
    const update: Partial<typeof userSettings.$inferInsert> = { updatedAt: new Date() };
    if (typeof body.monthlyBudgetCents === "number" && body.monthlyBudgetCents >= 0 && body.monthlyBudgetCents <= 1_000_000) update.monthlyBudgetCents = Math.round(body.monthlyBudgetCents);
    if (typeof body.allowPaidModels === "boolean") update.allowPaidModels = body.allowPaidModels;
    if (typeof body.preferredProvider === "string") update.preferredProvider = body.preferredProvider.slice(0, 40);
    if (typeof body.theme === "string" && ["light", "dark"].includes(body.theme)) update.theme = body.theme;
    const [settings] = await db.insert(userSettings).values({ userId: user.id, ...update }).onConflictDoUpdate({ target: userSettings.userId, set: update }).returning();
    await recordAudit(user.id, null, "settings.updated", { keys: Object.keys(body) });
    return Response.json({ settings });
  } catch (error) { return apiErrorResponse(error); }
}
