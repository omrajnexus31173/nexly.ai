import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { providerCredentials } from "@/db/schema";
import { requireApiUser } from "@/lib/auth";
import { apiErrorResponse, encryptSecret, recordAudit } from "@/lib/security";

const PROVIDERS = new Set(["openai", "anthropic", "gemini", "deepseek"]);

export async function POST(request: Request) {
  try {
    const user = await requireApiUser();
    const body = await request.json();
    const provider = String(body.provider || "");
    if (!PROVIDERS.has(provider)) return Response.json({ error: "Unsupported AI provider" }, { status: 400 });
    const [existing] = await db.select().from(providerCredentials).where(and(eq(providerCredentials.userId, user.id), eq(providerCredentials.provider, provider))).limit(1);
    if (body.action === "toggle" && existing) {
      const [updated] = await db.update(providerCredentials).set({ isEnabled: Boolean(body.isEnabled), updatedAt: new Date() }).where(eq(providerCredentials.id, existing.id)).returning();
      return Response.json({ provider: updated.provider, enabled: updated.isEnabled });
    }
    if (body.action === "budget") {
      const budgetCents = Number(body.budgetCents);
      if (!Number.isFinite(budgetCents) || budgetCents < 0) return Response.json({ error: "Invalid budget" }, { status: 400 });
      if (existing) {
        await db.update(providerCredentials).set({ budgetCents: Math.round(budgetCents), updatedAt: new Date() }).where(eq(providerCredentials.id, existing.id));
      } else {
        await db.insert(providerCredentials).values({ userId: user.id, provider, apiKeyEncrypted: encryptSecret("placeholder-disabled"), isEnabled: false, budgetCents: Math.round(budgetCents) });
      }
      return Response.json({ ok: true });
    }
    const apiKey = String(body.apiKey || "").trim();
    if (apiKey.length < 10) return Response.json({ error: "Provide a valid provider API key." }, { status: 400 });
    await db.insert(providerCredentials).values({ userId: user.id, provider, apiKeyEncrypted: encryptSecret(apiKey), isEnabled: true, budgetCents: typeof body.budgetCents === "number" ? body.budgetCents : 0 }).onConflictDoUpdate({
      target: [providerCredentials.userId, providerCredentials.provider],
      set: { apiKeyEncrypted: encryptSecret(apiKey), isEnabled: true, updatedAt: new Date() },
    });
    await recordAudit(user.id, null, "ai_provider_key_saved", { provider });
    return Response.json({ configured: true, provider });
  } catch (error) { return apiErrorResponse(error); }
}

export async function DELETE(request: Request) {
  try {
    const user = await requireApiUser();
    const provider = new URL(request.url).searchParams.get("provider") || "";
    if (!PROVIDERS.has(provider)) return Response.json({ error: "Invalid provider" }, { status: 400 });
    await db.delete(providerCredentials).where(and(eq(providerCredentials.userId, user.id), eq(providerCredentials.provider, provider)));
    await recordAudit(user.id, null, "ai_provider_key_removed", { provider });
    return Response.json({ ok: true });
  } catch (error) { return apiErrorResponse(error); }
}
