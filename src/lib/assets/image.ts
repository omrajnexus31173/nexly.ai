import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { modelUsageLogs, providerCredentials } from "@/db/schema";
import { getProviderStatus, resolveApiKey, type ProviderId } from "@/lib/ai/providers";
import { ApiAuthError } from "@/lib/auth";

// Real text-to-image generation via the user's configured provider.
// Hard rules (mirroring chat models): never call a paid API silently — the
// user must have authorized paid usage with a monthly budget, and a provider
// key must be configured (their own key in Settings, or a server env key).
// When nothing is eligible we fail loudly with configuration instructions
// instead of fabricating an image.
export async function generateProjectImage(
  userId: string,
  projectId: string,
  prompt: string
): Promise<{ name: string; mime: string; dataBase64: string; provider: ProviderId; model: string; costCents: number }> {
  const status = await getProviderStatus(userId);
  if (!status.allowPaidModels || status.monthlyBudgetCents <= 0) {
    throw new ApiAuthError("Image generation uses paid provider APIs. Enable paid usage and set a monthly budget in Settings first — NEXLY never charges silently.", 403);
  }
  const candidates: ProviderId[] = ["openai", "gemini"];
  for (const provider of candidates) {
    const info = status.availability.find((a) => a.provider === provider);
    if (!info?.configured || !info.enabled) continue;
    const budget = info.budgetCents || status.monthlyBudgetCents;
    if (info.spentCents >= status.monthlyBudgetCents || info.spentCents >= budget) continue;
    const apiKey = await resolveApiKey(userId, provider);
    if (!apiKey) continue;
    try {
      const result = provider === "openai"
        ? await callOpenAIImage(apiKey, prompt)
        : await callGeminiImage(apiKey, prompt);
      await db.insert(modelUsageLogs).values({ userId, projectId, provider, model: result.model, inputTokens: 0, outputTokens: 0, costCents: result.costCents, status: "success" });
      const [credential] = await db.select().from(providerCredentials).where(and(eq(providerCredentials.userId, userId), eq(providerCredentials.provider, provider))).limit(1);
      if (credential) {
        await db.update(providerCredentials).set({ spentCents: credential.spentCents + result.costCents, lastUsedAt: new Date(), lastError: null }).where(eq(providerCredentials.id, credential.id));
      }
      return { name: result.name, mime: "image/png", dataBase64: result.dataBase64, provider, model: result.model, costCents: result.costCents };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await db.insert(modelUsageLogs).values({ userId, projectId, provider, model: provider === "openai" ? "gpt-image-1" : "gemini-2.0-flash-preview-image-generation", inputTokens: 0, outputTokens: 0, costCents: 0, status: "error", errorMessage: message.slice(0, 400) });
      throw new ApiAuthError(`Image provider ${provider} failed: ${message}. Check the key in Settings or try again.`, 502);
    }
  }
  throw new ApiAuthError(
    "No image provider is configured. Add an OpenAI or Google Gemini API key in Settings (with paid usage authorized and a monthly budget), or set OPENAI_API_KEY / GEMINI_API_KEY on the server. NEXLY will not fabricate an image without a real provider.",
    503
  );
}

async function callOpenAIImage(apiKey: string, prompt: string): Promise<{ name: string; dataBase64: string; model: string; costCents: number }> {
  const baseUrl = (process.env.NEXLY_OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, "");
  const model = process.env.NEXLY_IMAGE_MODEL || "gpt-image-1";
  const response = await fetch(`${baseUrl}/images/generations`, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model, prompt: prompt.slice(0, 1500), size: "1024x1024", n: 1 }),
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok) throw new Error(`OpenAI Images HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`);
  const data = await response.json();
  const b64 = data.data?.[0]?.b64_json;
  if (!b64) throw new Error("OpenAI Images returned no image data (the model may require a different endpoint or parameters).");
  return { name: `image-${Date.now()}.png`, dataBase64: b64, model, costCents: 4 };
}

async function callGeminiImage(apiKey: string, prompt: string): Promise<{ name: string; dataBase64: string; model: string; costCents: number }> {
  const baseUrl = (process.env.NEXLY_GEMINI_BASE_URL || "https://generativelanguage.googleapis.com").replace(/\/+$/, "");
  const model = process.env.NEXLY_GEMINI_IMAGE_MODEL || "gemini-2.0-flash-preview-image-generation";
  const response = await fetch(`${baseUrl}/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: prompt.slice(0, 1500) }] }],
      generationConfig: { responseModalities: ["IMAGE"] },
    }),
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok) throw new Error(`Gemini image HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`);
  const data = await response.json();
  const part = (data.candidates?.[0]?.content?.parts || []).find((p: { inlineData?: { data?: string }; inline_data?: { data?: string } }) => p.inlineData?.data || p.inline_data?.data);
  const b64 = part?.inlineData?.data || part?.inline_data?.data;
  if (!b64) throw new Error("Gemini returned no image part (check the model name / image-generation access for this key).");
  return { name: `image-${Date.now()}.png`, dataBase64: b64, model, costCents: 3 };
}
