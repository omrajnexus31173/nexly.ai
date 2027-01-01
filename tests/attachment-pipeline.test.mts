// End-to-end attachment pipeline tests (real fixture bytes, mocked provider
// fetch at the HTTP boundary — NO paid calls).
//
// Proves the complete chain the user cares about:
//   fixture file bytes → prepareAttachments (sniff/validate/PDF-extract/OCR)
//   → engine → provider-specific payload.
// Assertions decode the base64 the provider would receive and compare BYTE FOR
// BYTE with the fixture / assert the extracted document facts are present —
// filenames alone never pass. Requires local DB (throwaway user/project);
// skips gracefully without one.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, describe, it } from "node:test";

process.env.DATABASE_URL ||= "postgresql://postgres:postgres@127.0.0.1:5433/postgres";
process.env.SESSION_SECRET ||= "unit-test-secret";
process.env.NEXLY_OPENAI_BASE_URL = "https://mock-openai.invalid/v1";
process.env.NEXLY_DEEPSEEK_BASE_URL = "https://mock-deepseek.invalid/v1";
process.env.NEXLY_ANTHROPIC_BASE_URL = "https://mock-anthropic.invalid";
process.env.NEXLY_GEMINI_BASE_URL = "https://mock-gemini.invalid";

const processing = await import("../src/lib/attachment-processing.ts");
const attachmentsLib = await import("../src/lib/attachments.ts");
const providers = await import("../src/lib/ai/providers.ts");
const engine = await import("../src/lib/agent/engine.ts");
const pdfExtract = await import("../src/lib/pdf-extract.ts");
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

// ---------- mocked provider fetch ----------
interface CapturedRequest { url: string; body: Record<string, unknown> }
const requests: CapturedRequest[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: unknown, init?: { body?: string }) => {
  requests.push({ url: String(url), body: init?.body ? JSON.parse(init.body) : {} });
  const u = String(url);
  if (u.includes("anthropic")) {
    return new Response(JSON.stringify({ content: [{ type: "text", text: "ok" }], usage: { input_tokens: 10, output_tokens: 5 } }), { status: 200, headers: { "Content-Type": "application/json" } });
  }
  if (u.includes("gemini") || u.includes("mock-gemini")) {
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "ok" }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 } }), { status: 200, headers: { "Content-Type": "application/json" } });
  }
  return new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }), { status: 200, headers: { "Content-Type": "application/json" } });
}) as typeof fetch;

const fixtureBytes = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url));
const fixtureB64 = (name: string) => fixtureBytes(name).toString("base64");

const ENV_KEYS = ["OPENAI_API_KEY", "DEEPSEEK_API_KEY", "ANTHROPIC_API_KEY", "GEMINI_API_KEY"] as const;
let userId = "";
let projectId = "";
before(async () => {
  if (!dbOk) return;
  for (const k of ENV_KEYS) process.env[k] = `test-${k.toLowerCase()}-key`;
  const stamp = Date.now();
  const [u] = await db.insert(schema.users).values({ email: `attach-${stamp}@nexly.local`, name: "Attach Test", passwordHash: "x" }).returning({ id: schema.users.id });
  userId = u.id;
  await db.insert(schema.userSettings).values({ userId, allowPaidModels: true, monthlyBudgetCents: 100000 });
  const [p] = await db.insert(schema.projects).values({ userId, name: "Attach Project", description: "pipeline test" }).returning({ id: schema.projects.id });
  projectId = p.id;
});
after(async () => {
  await pdfExtract.shutdownOcrWorker().catch(() => undefined);
  globalThis.fetch = realFetch;
  for (const k of ENV_KEYS) delete process.env[k];
  if (dbOk && userId) await db.delete(schema.users).where(eq(schema.users.id, userId)).catch(() => undefined);
});

// ---------- sniffing ----------
describe("sniffImageMediaType (magic bytes)", () => {
  it("identifies PNG/JPEG/GIF/WEBP fixtures", () => {
    assert.equal(attachmentsLib.sniffImageMediaType(fixtureBytes("screenshot-error.png")), "image/png");
    assert.equal(attachmentsLib.sniffImageMediaType(fixtureBytes("table.jpg")), "image/jpeg");
    assert.equal(attachmentsLib.sniffImageMediaType(fixtureBytes("diagram.gif")), "image/gif");
    assert.equal(attachmentsLib.sniffImageMediaType(fixtureBytes("diagram.webp")), "image/webp");
  });

  it("rejects text disguised as an image", () => {
    assert.equal(attachmentsLib.sniffImageMediaType(new TextEncoder().encode("hello png world")), null);
  });
});

// ---------- prepareAttachments ----------
describe("prepareAttachments (real bytes)", () => {
  it("passes real PNG bytes through byte-for-byte", async () => {
    const prepared = await processing.prepareAttachments(
      [{ name: "screenshot-error.png", kind: "image", mediaType: "image/png", data: fixtureB64("screenshot-error.png") }],
      "Find the error in this screenshot",
    );
    assert.equal(prepared.images.length, 1);
    assert.equal(prepared.images[0].mediaType, "image/png");
    const decoded = Buffer.from(prepared.images[0].data, "base64");
    assert.ok(decoded.equals(fixtureBytes("screenshot-error.png")), "provider-bound bytes must equal the uploaded file bytes");
    assert.deepEqual(prepared.rejected, []);
  });

  it("corrects a spoofed MIME type from magic bytes (JPEG claimed as PNG)", async () => {
    const prepared = await processing.prepareAttachments(
      [{ name: "table.png", kind: "image", mediaType: "image/png", data: fixtureB64("table.jpg") }],
      "read this table",
    );
    assert.equal(prepared.images.length, 1);
    assert.equal(prepared.images[0].mediaType, "image/jpeg");
  });

  it("rejects fake images with a stated reason (no silent drops)", async () => {
    const fake = Buffer.from("not an image at all", "utf8").toString("base64");
    const prepared = await processing.prepareAttachments(
      [{ name: "evil.png", kind: "image", mediaType: "image/png", data: fake }],
      "look at this",
    );
    assert.equal(prepared.images.length, 0);
    assert.equal(prepared.rejected.length, 1);
    assert.match(prepared.rejected[0].reason, /PNG, JPEG, WEBP, or GIF/);
  });

  it("extracts a text PDF into page-labeled context with page metadata", async () => {
    const prepared = await processing.prepareAttachments(
      [{ name: "report-text.pdf", kind: "pdf", data: fixtureB64("report-text.pdf") }],
      "Summarize this PDF",
    );
    assert.ok(prepared.context.includes("[Page 1]"), prepared.context.slice(0, 300));
    assert.ok(prepared.context.includes("Project Kuiper revenue grew 12 percent"));
    assert.ok(prepared.context.includes("[Page 2]"));
    assert.ok(prepared.context.includes("$2.44M"));
    assert.ok(prepared.context.includes("[Page 3]"));
    assert.ok(prepared.context.includes("March 4"));
    assert.equal(prepared.metadata.length, 1);
    assert.equal(prepared.metadata[0].kind, "pdf");
    assert.equal(prepared.metadata[0].pages, 3);
  });

  it("OCRs a scanned PDF and attaches rendered pages", async () => {
    const prepared = await processing.prepareAttachments(
      [{ name: "scanned.pdf", kind: "pdf", data: fixtureB64("scanned.pdf") }],
      "What is the invoice total?",
    );
    assert.ok(prepared.context.includes("INV-2026-0141"), prepared.context.slice(0, 400));
    assert.ok(prepared.context.includes("$4,280.00"));
    assert.ok(prepared.context.includes("Meridian Freight"));
    assert.ok(prepared.images.length >= 2, "rendered scanned pages attached for vision models");
    const firstBytes = Buffer.from(prepared.images[0].data, "base64");
    assert.equal(firstBytes[0], 0xff, "rendered page is a real JPEG");
    assert.equal(firstBytes[1], 0xd8);
  });

  it("answers page-specific questions: page 3 content is prioritized and labeled", async () => {
    const prepared = await processing.prepareAttachments(
      [{ name: "report-text.pdf", kind: "pdf", data: fixtureB64("report-text.pdf") }],
      "What happened on page 3 of this report?",
    );
    const idx3 = prepared.context.indexOf("[Page 3]");
    assert.ok(idx3 >= 0);
    assert.ok(prepared.context.slice(idx3).includes("March 4"));
    // The March 4 fact must not leak into the page 1 section.
    const p1 = prepared.context.slice(prepared.context.indexOf("[Page 1]"), idx3);
    assert.ok(!p1.includes("March 4"), "page sections must not bleed into each other");
  });
});

// ---------- full engine E2E (bytes reach the provider) ----------
describe("engine E2E — attachment bytes reach the provider payload", { skip: dbOk ? false : "local DB unavailable" }, () => {
  async function runChat(prompt: string, preference: string, images: providers.ChatImageAttachment[], context = "") {
    const events: Array<{ type: string; message: string }> = [];
    requests.length = 0;
    const result = await engine.runAgentSession({
      userId, projectId,
      prompt: `${prompt}${context}`,
      mode: "chat", preference,
      images,
      onEvent: (e) => { events.push(e); },
    });
    return { result, events, req: requests[0] };
  }

  it("OpenAI receives the actual screenshot bytes (base64-identical)", async () => {
    const prepared = await processing.prepareAttachments(
      [{ name: "screenshot-error.png", kind: "image", mediaType: "image/png", data: fixtureB64("screenshot-error.png") }],
      "Find the error in this screenshot",
    );
    const { req } = await runChat("Find the error in this screenshot", "openai", prepared.images, prepared.context);
    assert.ok(req, "provider was called");
    const msgs = req.body.messages as Array<Record<string, unknown>>;
    const last = msgs[msgs.length - 1];
    const content = last.content as Array<Record<string, unknown>>;
    const imgPart = content.find((p) => p.type === "image_url") as { image_url?: { url?: string } };
    assert.ok(imgPart?.image_url?.url?.startsWith("data:image/png;base64,"), "image_url data URI present");
    const sentBytes = Buffer.from(imgPart.image_url.url.split(",")[1], "base64");
    assert.ok(sentBytes.equals(fixtureBytes("screenshot-error.png")), "bytes sent to OpenAI must be the uploaded file's bytes");
  });

  it("Gemini receives the actual screenshot bytes as inlineData", async () => {
    const prepared = await processing.prepareAttachments(
      [{ name: "screenshot-error.png", kind: "image", mediaType: "image/png", data: fixtureB64("screenshot-error.png") }],
      "Explain this diagram",
    );
    const { req } = await runChat("Explain this diagram", "gemini", prepared.images, prepared.context);
    assert.ok(req, "provider was called");
    const contents = req.body.contents as Array<Record<string, unknown>>;
    const parts = contents[contents.length - 1].parts as Array<Record<string, unknown>>;
    const inline = parts.find((p) => "inlineData" in p) as { inlineData?: { data?: string } };
    assert.ok(inline?.inlineData?.data, "inlineData present");
    assert.ok(Buffer.from(inline.inlineData.data, "base64").equals(fixtureBytes("screenshot-error.png")));
  });

  it("DeepSeek (non-vision) gets NO image bytes and the user is told why", async () => {
    const prepared = await processing.prepareAttachments(
      [{ name: "screenshot-error.png", kind: "image", mediaType: "image/png", data: fixtureB64("screenshot-error.png") }],
      "Find the error in this screenshot",
    );
    const { req, events } = await runChat("Find the error in this screenshot", "deepseek", prepared.images, prepared.context);
    assert.ok(req, "provider was called");
    const bodyText = JSON.stringify(req.body);
    assert.ok(!bodyText.includes("image_url"), "no image parts for a non-vision model");
    assert.ok(!bodyText.includes(fixtureB64("screenshot-error.png").slice(0, 64)), "no image bytes leak into a text payload");
    assert.ok(bodyText.includes("cannot view images"), "model-facing honesty note present");
    assert.ok(
      events.some((e) => e.type === "fallback" && e.message.includes("can't view images")),
      `user-facing fallback warning emitted (got: ${events.map((e) => e.type).join(",")})`,
    );
  });

  it("scanned PDF OCR text reaches a text-only model (DeepSeek)", async () => {
    const prepared = await processing.prepareAttachments(
      [{ name: "scanned.pdf", kind: "pdf", data: fixtureB64("scanned.pdf") }],
      "What is the invoice total in this PDF?",
    );
    const { req } = await runChat("What is the invoice total in this PDF?", "deepseek", [], prepared.context);
    assert.ok(req, "provider was called");
    const bodyText = JSON.stringify(req.body);
    assert.ok(bodyText.includes("INV-2026-0141"), "OCR invoice number reached the text model");
    assert.ok(bodyText.includes("$4,280.00"), "OCR amount reached the text model");
    assert.ok(bodyText.includes("[PDF attachment: scanned.pdf"));
  });

  it("auto preference with only a non-vision provider configured still warns honestly", async () => {
    const prepared = await processing.prepareAttachments(
      [{ name: "diagram.png", kind: "image", mediaType: "image/png", data: fixtureB64("diagram.png") }],
      "Explain this diagram",
    );
    // Temporarily hide non-DeepSeek keys so Auto resolves to DeepSeek-first.
    const saved = { ...process.env };
    delete process.env.OPENAI_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      const { events } = await runChat("Explain this diagram", "auto", prepared.images, prepared.context);
      assert.ok(
        events.some((e) => e.type === "fallback" && e.message.includes("can't view images")),
        "auto + non-vision-only must still warn",
      );
    } finally {
      Object.assign(process.env, saved);
    }
  });
});
