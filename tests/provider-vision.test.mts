// Provider vision payload tests (mocked fetch, NO paid calls).
// Verifies the image-attachment plumbing in src/lib/ai/providers.ts:
// vision-capable models (OpenAI, Anthropic, Gemini) receive native image
// parts; non-vision models (DeepSeek, local) receive the text plus an
// honest note that the image was not processed — never a fake image part.
// Requires a reachable local DB (throwaway user with env keys); skips
// gracefully without one, like tests/provider-contract.test.mts.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

process.env.DATABASE_URL ||= "postgresql://postgres:postgres@127.0.0.1:5433/postgres";
process.env.SESSION_SECRET ||= "unit-test-secret";
process.env.NEXLY_OPENAI_BASE_URL = "https://mock-openai.invalid/v1";
process.env.NEXLY_DEEPSEEK_BASE_URL = "https://mock-deepseek.invalid/v1";
process.env.NEXLY_ANTHROPIC_BASE_URL = "https://mock-anthropic.invalid";
process.env.NEXLY_GEMINI_BASE_URL = "https://mock-gemini.invalid";

const providers = await import("../src/lib/ai/providers.ts");
const schema = await import("../src/db/schema.ts");
const { db, pool } = await import("../src/db/index.ts");
const { eq } = await import("drizzle-orm");

let dbOk = false;
try {
  await Promise.race([
    pool.query("select 1"),
    new Promise((_, reject) => setTimeout(() => reject(new Error("db timeout")), 3000)),
  ]);
  dbOk = true;
} catch {
  dbOk = false;
}

// ---------- mocked fetch ----------
interface CapturedRequest { url: string; body: Record<string, unknown> }
const requests: CapturedRequest[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: unknown, init?: { body?: string }) => {
  requests.push({ url: String(url), body: init?.body ? JSON.parse(init.body) : {} });
  const u = String(url);
  if (u.includes("anthropic")) {
    return new Response(JSON.stringify({ content: [{ type: "text", text: "ok" }], usage: { input_tokens: 10, output_tokens: 5 } }), { status: 200, headers: { "Content-Type": "application/json" } });
  }
  if (u.includes("gemini") || u.includes("generativelanguage") || u.includes("mock-gemini")) {
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "ok" }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 } }), { status: 200, headers: { "Content-Type": "application/json" } });
  }
  return new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }), { status: 200, headers: { "Content-Type": "application/json" } });
}) as typeof fetch;

const ENV_KEYS = ["OPENAI_API_KEY", "DEEPSEEK_API_KEY", "ANTHROPIC_API_KEY", "GEMINI_API_KEY"] as const;
let userId = "";
before(async () => {
  if (!dbOk) return;
  for (const k of ENV_KEYS) process.env[k] = `test-${k.toLowerCase()}-key`;
  const stamp = Date.now();
  const [u] = await db.insert(schema.users).values({ email: `vision-${stamp}@nexly.local`, name: "Vision Test", passwordHash: "x" }).returning({ id: schema.users.id });
  userId = u.id;
  await db.insert(schema.userSettings).values({ userId, allowPaidModels: true, monthlyBudgetCents: 100000 });
});
after(async () => {
  globalThis.fetch = realFetch;
  for (const k of ENV_KEYS) delete process.env[k];
  if (dbOk && userId) await db.delete(schema.users).where(eq(schema.users.id, userId)).catch(() => undefined);
});

function model(id: string) {
  const found = providers.MODEL_REGISTRY.find((m) => m.id === id);
  assert.ok(found, `model ${id} in registry`);
  return found;
}

const IMAGE = { name: "screenshot.png", mediaType: "image/png", data: "aGVsbG8td29ybGQ=" };
const withImage: providers.ChatMessage[] = [
  { role: "system", content: "You are helpful." },
  { role: "user", content: "What does this screenshot show?", images: [IMAGE] },
];
const withoutImage: providers.ChatMessage[] = [
  { role: "system", content: "You are helpful." },
  { role: "user", content: "Hello there." },
];

describe("provider vision payloads (mocked fetch)", { skip: dbOk ? false : "local DB unavailable" }, () => {
  it("registry flags vision capability per model", () => {
    assert.equal(model("gpt-4.1-mini").supportsVision, true);
    assert.equal(model("gpt-4.1").supportsVision, true);
    assert.equal(model("claude-haiku-4-5").supportsVision, true);
    assert.equal(model("claude-sonnet-4-5").supportsVision, true);
    assert.equal(model("gemini-3.5-flash-lite").supportsVision, true);
    assert.equal(model("deepseek-chat").supportsVision, false);
    assert.equal(model("nexly-local-architect").supportsVision, false);
  });

  it("OpenAI vision model receives an image_url part", async () => {
    requests.length = 0;
    await providers.invokeModel(userId, null, model("gpt-4.1-mini"), withImage, []);
    const body = requests[0].body;
    const msgs = body.messages as Array<Record<string, unknown>>;
    const last = msgs[msgs.length - 1];
    const content = last.content as Array<Record<string, unknown>>;
    assert.ok(Array.isArray(content), "content should be parts array");
    const textPart = content.find((p) => p.type === "text") as { text?: string };
    assert.ok(textPart?.text?.includes("screenshot"), "text part present");
    const imgPart = content.find((p) => p.type === "image_url") as { image_url?: { url?: string } };
    assert.ok(imgPart, "image_url part present");
    assert.equal(imgPart.image_url?.url, `data:image/png;base64,${IMAGE.data}`);
  });

  it("OpenAI without images keeps plain string content", async () => {
    requests.length = 0;
    await providers.invokeModel(userId, null, model("gpt-4.1-mini"), withoutImage, []);
    const msgs = requests[0].body.messages as Array<Record<string, unknown>>;
    assert.equal(msgs[msgs.length - 1].content, "Hello there.");
  });

  it("DeepSeek (no vision) gets text + honest not-processed note, no image part", async () => {
    requests.length = 0;
    await providers.invokeModel(userId, null, model("deepseek-chat"), withImage, []);
    const msgs = requests[0].body.messages as Array<Record<string, unknown>>;
    const content = msgs[msgs.length - 1].content;
    assert.equal(typeof content, "string");
    assert.ok((content as string).includes("What does this screenshot show?"));
    assert.ok((content as string).includes("cannot view images"), content as string);
    assert.ok((content as string).includes("screenshot.png"));
    assert.ok(!(content as string).includes("image_url"));
  });

  it("Anthropic vision model receives a base64 image block", async () => {
    requests.length = 0;
    await providers.invokeModel(userId, null, model("claude-haiku-4-5"), withImage, []);
    const body = requests[0].body;
    const msgs = body.messages as Array<Record<string, unknown>>;
    const last = msgs[msgs.length - 1];
    const content = last.content as Array<Record<string, unknown>>;
    assert.ok(Array.isArray(content), "content should be blocks array");
    const imgBlock = content.find((p) => p.type === "image") as { source?: Record<string, unknown> };
    assert.ok(imgBlock, "image block present");
    assert.equal(imgBlock.source?.type, "base64");
    assert.equal(imgBlock.source?.media_type, "image/png");
    assert.equal(imgBlock.source?.data, IMAGE.data);
  });

  it("Gemini vision model receives inlineData", async () => {
    requests.length = 0;
    await providers.invokeModel(userId, null, model("gemini-3.5-flash-lite"), withImage, []);
    const body = requests[0].body;
    const contents = body.contents as Array<Record<string, unknown>>;
    const last = contents[contents.length - 1];
    const parts = last.parts as Array<Record<string, unknown>>;
    const inline = parts.find((p) => "inlineData" in p) as { inlineData?: { mimeType?: string; data?: string } };
    assert.ok(inline, "inlineData part present");
    assert.equal(inline.inlineData?.mimeType, "image/png");
    assert.equal(inline.inlineData?.data, IMAGE.data);
  });
});
