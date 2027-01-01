// Conversational-intent regression tests (mocked fetch, NO paid calls).
// Ordinary conversation (greetings/thanks/casual questions) must be
// answered directly with NO tools offered — never routed through the
// project-inspection task framing. Project inspection, development
// requests, and bare follow-ups keep the normal tool-enabled flow.
// Engine tests require the local DB and skip gracefully without one.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

process.env.DATABASE_URL ||= "postgresql://postgres:postgres@127.0.0.1:5433/postgres";
process.env.SESSION_SECRET ||= "unit-test-secret";
process.env.NEXLY_OPENAI_BASE_URL = "https://mock-openai.invalid/v1";
process.env.NEXLY_DEEPSEEK_BASE_URL = "https://mock-deepseek.invalid/v1";
process.env.NEXLY_ANTHROPIC_BASE_URL = "https://mock-anthropic.invalid";
process.env.NEXLY_GEMINI_BASE_URL = "https://mock-gemini.invalid";

const intent = await import("../src/lib/agent/intent.ts");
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
let scenario: (req: CapturedRequest) => Response = () => { throw new Error("no scenario set"); };
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: unknown, init?: { body?: string }) => {
  const req: CapturedRequest = { url: String(url), body: init?.body ? JSON.parse(init.body) : {} };
  requests.push(req);
  return scenario(req);
}) as typeof fetch;

function jsonRes(obj: unknown, status = 200): Response {
  return new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json" } });
}
function providerText(req: CapturedRequest, text: string): Response {
  if (req.url.includes("mock-anthropic")) return jsonRes({ content: [{ type: "text", text }], usage: { input_tokens: 1, output_tokens: 1 } });
  if (req.url.includes("mock-gemini")) return jsonRes({ candidates: [{ content: { parts: [{ text }] } }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1 } });
  return jsonRes({ choices: [{ message: { content: text } }], usage: { prompt_tokens: 1, completion_tokens: 1 } });
}
function providerToolCall(req: CapturedRequest, name: string, args: Record<string, unknown>): Response {
  if (req.url.includes("mock-anthropic")) return jsonRes({ content: [{ type: "tool_use", id: "t1", name, input: args }], usage: { input_tokens: 1, output_tokens: 1 } });
  if (req.url.includes("mock-gemini")) return jsonRes({ candidates: [{ content: { parts: [{ functionCall: { name, args } }] } }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1 } });
  return jsonRes({ choices: [{ message: { content: "", tool_calls: [{ id: "c1", type: "function", function: { name, arguments: JSON.stringify(args) } }] } }], usage: { prompt_tokens: 1, completion_tokens: 1 } });
}
const failAllProviders = (req: CapturedRequest): Response => {
  if (req.url.includes("mock-openai")) return jsonRes({ error: { message: "You have no credits remaining", type: "insufficient_quota" } }, 429);
  if (req.url.includes("mock-anthropic")) return jsonRes({ type: "error", error: { type: "invalid_request_error", message: "Your credit balance is too low" } }, 400);
  if (req.url.includes("mock-gemini")) return jsonRes({ error: { code: 404, message: "This model is no longer available to new users", status: "NOT_FOUND" } }, 404);
  return jsonRes({ error: { message: "Insufficient Balance", type: "insufficient_balance" } }, 402);
};
function requestHasTools(req: CapturedRequest): boolean {
  return Array.isArray(req.body.tools) && (req.body.tools as unknown[]).length > 0;
}

const ENV_KEYS = ["OPENAI_API_KEY", "DEEPSEEK_API_KEY", "ANTHROPIC_API_KEY", "GEMINI_API_KEY"] as const;
before(async () => {
  if (!dbOk) return;
  for (const k of ENV_KEYS) process.env[k] = `test-${k.toLowerCase()}-key`;
});

let engine: typeof import("../src/lib/agent/engine.ts") | undefined;
after(async () => {
  globalThis.fetch = realFetch;
  for (const k of ENV_KEYS) delete process.env[k];
});

async function freshProject(label: string) {
  engine ??= await import("../src/lib/agent/engine.ts");
  const stamp = `${label}-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  const [u] = await db.insert(schema.users).values({ email: `intent-${stamp}@nexly.local`, name: "Intent Test", passwordHash: "x" }).returning({ id: schema.users.id });
  await db.insert(schema.userSettings).values({ userId: u.id, allowPaidModels: true, monthlyBudgetCents: 100000 });
  const [proj] = await db.insert(schema.projects).values({ userId: u.id, name: "Intent Project", description: "Intent test project" }).returning({ id: schema.projects.id });
  return { userId: u.id, projectId: proj.id };
}
async function cleanup(userId: string) {
  await db.delete(schema.users).where(eq(schema.users.id, userId)).catch(() => undefined);
}

describe("conversational intent classifier", () => {
  const cases: Array<[string, string | null]> = [
    ["hi", "greeting"],
    ["Hello there", "greeting"],
    ["Good morning!", "greeting"],
    ["Hi, how are you?", "greeting"],
    ["Thanks", "thanks"],
    ["thank you so much!", "thanks"],
    ["hey, thanks!", "thanks"],
    ["Bye for now", "farewell"],
    ["How are you?", "wellbeing"],
    ["How is it going?", "wellbeing"],
    ["Who are you?", "capability"],
    ["What can you do?", "capability"],
    ["What is the capital of France?", null],
    ["Who is OMRAJSINH RAVALJI?", null],
    ["who is omrajsinh ravalji?", null],
    ["Who is Mahatma Gandhi?", null],
    ["What is the Eiffel Tower?", null],
    ["Tell me about OMRAJSINH RAVALJI", null],
    ["What is CSS?", null],
    ["Who is your favourite singer?", null],
    ["Tell me a joke", "casual"],
    ["Explain recursion to me", "casual"],
    ["today there is a special day", "casual"],
    ["i'm feeling bored today", "casual"],
    ["nice weather today", "casual"],
    ["do it now", null],
    ["continue", null],
    ["the header is broken", null],
    ["Redesign the whole landing page", null],
    ["List the files in this project", null],
    ["Show me src/App.tsx", null],
    ["Summarize this project", null],
    ["Build a bakery website with a menu", null],
    ["Fix the login bug", null],
    ["Add a dark header to the website", null],
    ["Why is this page blank?", null],
    ["yes please go ahead", null],
    ["ok", null],
    ["thanks, now add a menu to the header", null],
    ["Hi, I would like you to build a full e-commerce website with cart and checkout please", null],
  ];
  for (const [prompt, expected] of cases) {
    it(`classifies ${JSON.stringify(prompt)} -> ${expected ?? "normal flow"}`, () => {
      const got = intent.classifyConversationalIntent(prompt);
      assert.equal(got?.category ?? null, expected);
    });
  }

  it("local conversational responses are category-level, never project summaries", () => {
    for (const category of ["greeting", "thanks", "farewell", "wellbeing", "capability", "casual"] as const) {
      const text = intent.conversationalLocalResponse(category);
      assert.ok(text.length > 0 && text.length < 240, category);
      assert.ok(!/Project Context|inspected|file list/i.test(text), `${category} must not summarise the project`);
    }
  });
});

describe("engine conversational handling (mocked fetch)", { skip: dbOk ? false : "local DB unavailable" }, () => {
  async function runChat(fixture: { userId: string; projectId: string }, mode: "chat" | "build", prompt: string, preference = "auto") {
    const events: Array<{ type: string; message: string }> = [];
    const result = await engine!.runAgentSession({
      userId: fixture.userId, projectId: fixture.projectId, prompt, mode, preference,
      onEvent: (e: { type: string; message: string }) => { events.push(e); },
    });
    return { result, events };
  }

  it("greeting in CHAT mode: provider called with NO tools, natural reply, no unwrapped task framing", async () => {
    const fx = await freshProject("greet-chat");
    requests.length = 0;
    scenario = (req) => providerText(req, "Hello! How can I help you today?");
    try {
      const { result, events } = await runChat(fx, "chat", "hi");
      assert.equal(result.message, "Hello! How can I help you today?");
      assert.equal(result.changedPaths.length, 0);
      assert.ok(requests.length >= 1);
      assert.ok(requests.every((r) => !requestHasTools(r)), "no tools offered on conversational turn");
      assert.ok(!JSON.stringify(requests[0].body).includes("Current file list"), "prompt not wrapped in inspection-task framing");
      assert.ok(!events.some((e) => e.type === "tool"), "no tool executions for a greeting");
    } finally { await cleanup(fx.userId); }
  });

  it("greeting in BUILD mode: natural reply, no tools, no no-changes honesty prefix", async () => {
    const fx = await freshProject("greet-build");
    requests.length = 0;
    scenario = (req) => providerText(req, "Hello! What are we building today?");
    try {
      const { result } = await runChat(fx, "build", "Hi, how are you?");
      assert.equal(result.message, "Hello! What are we building today?");
      assert.ok(!result.message.includes("did not change any project files"));
      assert.ok(requests.every((r) => !requestHasTools(r)));
      assert.equal(result.changedPaths.length, 0);
    } finally { await cleanup(fx.userId); }
  });

  it("thank-you and general questions are answered conversationally without tools", async () => {
    const fx = await freshProject("thanks");
    try {
      requests.length = 0;
      scenario = (req) => providerText(req, "You're welcome!");
      const thanks = await runChat(fx, "chat", "Thanks");
      assert.equal(thanks.result.message, "You're welcome!");
      assert.ok(requests.every((r) => !requestHasTools(r)));

      // "What is the capital of France?" is a named-entity question
      // and now takes the tool flow (web_search available) — covered
      // in tests/web-search.test.mts; it is no longer a casual-chat case.
    } finally { await cleanup(fx.userId); }
  });

  it("project inspection request still gets tools and executes them", async () => {
    const fx = await freshProject("inspect");
    requests.length = 0;
    let calls = 0;
    scenario = (req) => {
      calls += 1;
      return calls === 1 ? providerToolCall(req, "list_files", {}) : providerText(req, "You currently have 1 file.");
    };
    try {
      const { result, events } = await runChat(fx, "chat", "List the files in this project", "openai");
      assert.ok(requestHasTools(requests[0]), "tools offered for inspection request");
      assert.ok(events.some((e) => e.type === "tool" && e.message.includes("list_files")), "list_files executed");
      assert.match(result.message, /1 file/);
    } finally { await cleanup(fx.userId); }
  });

  it("development request in BUILD keeps normal tool-enabled flow", async () => {
    const fx = await freshProject("devreq");
    requests.length = 0;
    scenario = (req) => providerText(req, "I'll add a dark header next.");
    try {
      const { result } = await runChat(fx, "build", "Add a dark header to the website", "openai");
      assert.ok(requestHasTools(requests[0]), "tools offered for development request");
      assert.match(result.message, /did not change any project files/, "normal BUILD honesty path preserved");
    } finally { await cleanup(fx.userId); }
  });

  it("bare follow-up keeps normal flow (tools offered, context from DB unchanged)", async () => {
    const fx = await freshProject("followup");
    requests.length = 0;
    scenario = (req) => providerText(req, "Continuing as requested.");
    try {
      const { result } = await runChat(fx, "chat", "yes please go ahead", "openai");
      assert.ok(requestHasTools(requests[0]), "follow-ups are not stripped to tool-less chat");
      assert.equal(result.changedPaths.length, 0);
    } finally { await cleanup(fx.userId); }
  });

  it("conversational turn with all providers failing: local greeting (not project summary) + exactly one classified error event", async () => {
    const fx = await freshProject("convfail");
    requests.length = 0;
    scenario = failAllProviders;
    try {
      const { result, events } = await runChat(fx, "chat", "hi");
      assert.match(result.message, /^Hello!/);
      assert.ok(!result.message.includes("Project Context"), "no inspection summary for a greeting");
      const errorEvents = events.filter((e) => e.type === "error");
      assert.equal(errorEvents.length, 1);
      assert.match(errorEvents[0].message, /External providers failed — this answer was produced by NEXLY Local Architect instead:/);
      assert.ok(!/Local Architect failed/.test(errorEvents[0].message));
      assert.equal(result.changedPaths.length, 0);
    } finally { await cleanup(fx.userId); }
  });

  it("casual statement in CHAT mode is answered without tools (no inspection framing, no read_file)", async () => {
    const fx = await freshProject("casualstmt");
    requests.length = 0;
    scenario = (req) => providerText(req, "It sure is! What's special about today for you?");
    try {
      const { result, events } = await runChat(fx, "chat", "today there is a special day");
      assert.equal(result.message, "It sure is! What's special about today for you?");
      assert.ok(requests.every((r) => !requestHasTools(r)), "no tools offered for a casual statement");
      assert.ok(!events.some((e) => e.type === "tool"), "no read_file/inspection tool call");
      assert.ok(!JSON.stringify(requests[0].body).includes("Current file list"), "no inspection-task framing");
      assert.ok(JSON.stringify(requests[0].body).includes("Do not turn casual conversation into a project task"), "anti-task-creation instruction present");
    } finally { await cleanup(fx.userId); }
  });

  it("CHAT project questions use conditional-inspection framing, not blanket inspection", async () => {
    const fx = await freshProject("chatframe");
    requests.length = 0;
    let calls = 0;
    scenario = (req) => {
      calls += 1;
      return calls === 1 ? providerToolCall(req, "list_files", {}) : providerText(req, "You currently have 1 file.");
    };
    try {
      const { events } = await runChat(fx, "chat", "List the files in this project", "openai");
      assert.ok(requestHasTools(requests[0]), "tools still offered for project questions");
      const flat = JSON.stringify(requests[0].body);
      assert.ok(flat.includes("Inspect project files only if they ask about this project"), "conditional-inspection guidance present");
      assert.ok(!flat.includes("Inspect files and answer without editing"), "old blanket-inspection framing removed");
      assert.ok(events.some((e) => e.type === "tool" && e.message.includes("list_files")), "inspection still executes when asked");
    } finally { await cleanup(fx.userId); }
  });
});
