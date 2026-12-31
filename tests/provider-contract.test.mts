// M1-A provider conformance contract tests (mocked fetch, NO paid calls).
// Covers: multi-turn tool continuation (OpenAI/DeepSeek D1), Gemini
// function-response name matching (D2), environment-key budget accounting
// (D3), streamed token usage (D4), provider-aware output caps (D5),
// submit_project_plan removal (D6), parallel tool calls, streaming,
// retry + circuit breaker. Requires a reachable local DB (tests insert and
// clean up their own throwaway users); skips gracefully without one.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

process.env.DATABASE_URL ||= "postgresql://postgres:postgres@127.0.0.1:5433/postgres";
process.env.SESSION_SECRET ||= "unit-test-secret";
process.env.NEXLY_OPENAI_BASE_URL = "https://mock-openai.invalid/v1";
process.env.NEXLY_DEEPSEEK_BASE_URL = "https://mock-deepseek.invalid/v1";
process.env.NEXLY_ANTHROPIC_BASE_URL = "https://mock-anthropic.invalid";
process.env.NEXLY_GEMINI_BASE_URL = "https://mock-gemini.invalid";

const providers = await import("../src/lib/ai/providers.ts");
const engine = await import("../src/lib/agent/engine.ts");
const schema = await import("../src/db/schema.ts");
const { db, pool } = await import("../src/db/index.ts");
const { AGENT_TOOL_DEFINITIONS } = await import("../src/lib/agent/tools.ts");
const { encryptSecret } = await import("../src/lib/security.ts");
const { and, desc, eq } = await import("drizzle-orm");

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
interface CapturedRequest { url: string; body: Record<string, unknown>; headers: Record<string, string> }
const requests: CapturedRequest[] = [];
let scenario: (req: CapturedRequest) => Response = () => { throw new Error("no scenario set"); };
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: unknown, init?: { body?: string; headers?: Record<string, string> }) => {
  const req: CapturedRequest = {
    url: String(url),
    body: init?.body ? JSON.parse(init.body) : {},
    headers: init?.headers || {},
  };
  requests.push(req);
  return scenario(req);
}) as typeof fetch;

function jsonRes(obj: unknown, status = 200): Response {
  return new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json" } });
}
function sseRes(chunks: string[]): Response {
  const enc = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(enc.encode(c));
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } });
}
function lastReq(): CapturedRequest {
  const req = requests[requests.length - 1];
  assert.ok(req, "expected a captured request");
  return req;
}
function model(id: string) {
  const found = providers.MODEL_REGISTRY.find((m) => m.id === id);
  assert.ok(found, `model ${id} in registry`);
  return found;
}
type Msg = Record<string, unknown>;
const SYS: Msg = { role: "system", content: "You are a coding agent." };
const USR: Msg = { role: "user", content: "Build the app." };
function multiTurn(withToolName = true): Msg[] {
  const toolMsg: Msg = { role: "tool", toolCallId: "call_1", content: "Created src/App.tsx" };
  if (withToolName) toolMsg.toolName = "create_file";
  return [
    SYS, USR,
    { role: "assistant", content: "", toolCalls: [{ id: "call_1", name: "create_file", arguments: { path: "src/App.tsx", content: "x" } }] },
    toolMsg,
  ];
}
function toolNames(body: Record<string, unknown>): string[] {
  const tools = (body.tools as Array<Record<string, unknown>> | undefined) || [];
  return tools.map((t) => {
    const fn = t.function as Record<string, unknown> | undefined;
    return String(fn?.name || t.name || "");
  });
}

// ---------- fixtures ----------
let budgetedUser = "";
let noPaidUser = "";
let otherUser = "";
const ENV_KEYS = ["OPENAI_API_KEY", "DEEPSEEK_API_KEY", "ANTHROPIC_API_KEY", "GEMINI_API_KEY"] as const;

before(async () => {
  if (!dbOk) return;
  for (const k of ENV_KEYS) process.env[k] = `test-${k.toLowerCase()}-key`;
  const stamp = Date.now();
  const [u1] = await db.insert(schema.users).values({ email: `contract-budget-${stamp}@nexly.local`, name: "Contract Budget", passwordHash: "x" }).returning({ id: schema.users.id });
  const [u2] = await db.insert(schema.users).values({ email: `contract-nopaid-${stamp}@nexly.local`, name: "Contract NoPaid", passwordHash: "x" }).returning({ id: schema.users.id });
  const [u3] = await db.insert(schema.users).values({ email: `contract-other-${stamp}@nexly.local`, name: "Contract Other", passwordHash: "x" }).returning({ id: schema.users.id });
  budgetedUser = u1.id;
  noPaidUser = u2.id;
  otherUser = u3.id;
  await db.insert(schema.userSettings).values({ userId: budgetedUser, allowPaidModels: true, monthlyBudgetCents: 1000 });
  await db.insert(schema.userSettings).values({ userId: noPaidUser, allowPaidModels: false, monthlyBudgetCents: 0 });
  await db.insert(schema.userSettings).values({ userId: otherUser, allowPaidModels: true, monthlyBudgetCents: 100000 });
  // User-key credential for Anthropic (must win over env key).
  await db.insert(schema.providerCredentials).values({
    userId: budgetedUser, provider: "anthropic", apiKeyEncrypted: encryptSecret("test-user-anthropic-key"),
    isEnabled: true, budgetCents: 100000, spentCents: 0,
  });
});

after(async () => {
  globalThis.fetch = realFetch;
  for (const k of ENV_KEYS) delete process.env[k];
  if (dbOk && budgetedUser) {
    await db.delete(schema.users).where(eq(schema.users.id, budgetedUser)).catch(() => undefined);
    await db.delete(schema.users).where(eq(schema.users.id, noPaidUser)).catch(() => undefined);
    await db.delete(schema.users).where(eq(schema.users.id, otherUser)).catch(() => undefined);
  }
});

describe("provider conformance (mocked fetch)", { skip: dbOk ? false : "local DB unavailable" }, () => {
  it("registry carries safe provider-aware output caps (D5)", () => {
    for (const m of providers.MODEL_REGISTRY) assert.ok(m.maxOutputTokens >= 4096, `${m.id} cap`);
    assert.equal(model("deepseek-chat").maxOutputTokens, 8192);
    assert.equal(model("gpt-4.1-mini").maxOutputTokens, 16384);
    assert.equal(model("claude-sonnet-4-5").maxOutputTokens, 16384);
    assert.equal(model("gemini-3.5-flash-lite").maxOutputTokens, 16384);
    assert.equal(providers.MODEL_REGISTRY.some((m) => m.id === "gemini-2.5-flash"), false, "deprecated gemini-2.5-flash removed from registry");
  });

  it("OpenAI: tools survive into turn 2 (D1), no submit_project_plan (D6), cap applied (D5)", async () => {
    requests.length = 0;
    scenario = () => jsonRes({ choices: [{ message: { content: "done" } }], usage: { prompt_tokens: 100, completion_tokens: 50 } });
    const result = await providers.invokeModel(budgetedUser, null, model("gpt-4.1-mini"), multiTurn() as never, AGENT_TOOL_DEFINITIONS);
    const req = lastReq();
    assert.match(req.url, /^https:\/\/mock-openai\.invalid\/v1\/chat\/completions/);
    const names = toolNames(req.body);
    assert.equal(names.length, AGENT_TOOL_DEFINITIONS.length, "all tools resent on turn 2");
    assert.ok(names.includes("create_file") && names.includes("run_build"));
    assert.ok(!names.includes("submit_project_plan"), "dead tool removed");
    assert.equal(req.body.tool_choice, "auto");
    assert.equal(req.body.max_tokens, 16384);
    const msgs = req.body.messages as Array<Record<string, unknown>>;
    const asst = msgs.find((m) => m.role === "assistant") as Record<string, unknown>;
    const toolMsg = msgs.find((m) => m.role === "tool") as Record<string, unknown>;
    assert.equal(((asst.tool_calls as Array<Record<string, unknown>>)[0]).id, "call_1");
    assert.equal(toolMsg.tool_call_id, "call_1");
    assert.equal(result.text, "done");
    assert.equal(result.inputTokens, 100);
  });

  it("OpenAI streaming: parallel tool calls assembled, usage requested and recorded (D4)", async () => {
    requests.length = 0;
    scenario = () => sseRes([
      'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"create_file","arguments":"{\\"path\\":\\"src/App.tsx\\",\\"con"}}]}}]}\n\n',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"tent\\":\\"x\\"}"}},{"index":1,"id":"c2","function":{"name":"list_files","arguments":"{}"}}]}}]}\n\n',
      'data: {"choices":[],"usage":{"prompt_tokens":1234,"completion_tokens":567}}\n\n',
      "data: [DONE]\n\n",
    ]);
    const result = await providers.invokeModel(budgetedUser, null, model("gpt-4.1-mini"), multiTurn() as never, AGENT_TOOL_DEFINITIONS, async () => undefined);
    const req = lastReq();
    assert.equal(req.body.stream, true);
    assert.deepEqual(req.body.stream_options, { include_usage: true });
    assert.equal(result.toolCalls.length, 2);
    assert.equal(result.toolCalls[0].name, "create_file");
    assert.equal((result.toolCalls[0].arguments as { path?: string }).path, "src/App.tsx");
    assert.equal(result.toolCalls[1].name, "list_files");
    assert.equal(result.inputTokens, 1234);
    assert.equal(result.outputTokens, 567);
  });

  it("DeepSeek: multi-turn tools sent to the DeepSeek endpoint (D1)", async () => {
    requests.length = 0;
    scenario = () => jsonRes({ choices: [{ message: { content: "ok" } }], usage: { prompt_tokens: 10, completion_tokens: 5 } });
    await providers.invokeModel(budgetedUser, null, model("deepseek-chat"), multiTurn() as never, AGENT_TOOL_DEFINITIONS);
    const req = lastReq();
    assert.match(req.url, /^https:\/\/mock-deepseek\.invalid\/v1\/chat\/completions/);
    assert.equal(toolNames(req.body).length, AGENT_TOOL_DEFINITIONS.length);
    assert.equal(req.body.max_tokens, 8192);
    assert.equal(req.headers.Authorization, "Bearer test-deepseek_api_key-key");
  });

  it("Anthropic: multi-turn tool_result ids, user key wins over env, parallel tool_use parsed", async () => {
    requests.length = 0;
    scenario = () => jsonRes({
      content: [
        { type: "text", text: "hi" },
        { type: "tool_use", id: "t1", name: "create_file", input: { path: "a.ts", content: "y" } },
        { type: "tool_use", id: "t2", name: "run_build", input: {} },
      ],
      usage: { input_tokens: 10000, output_tokens: 5000 },
    });
    const result = await providers.invokeModel(budgetedUser, null, model("claude-haiku-4-5"), multiTurn() as never, AGENT_TOOL_DEFINITIONS);
    const req = lastReq();
    assert.match(req.url, /^https:\/\/mock-anthropic\.invalid\/v1\/messages/);
    assert.equal(req.headers["x-api-key"], "test-user-anthropic-key", "stored user key takes precedence over env key");
    assert.equal(req.body.max_tokens, 16384);
    const tools = req.body.tools as Array<Record<string, unknown>>;
    assert.equal(tools.length, AGENT_TOOL_DEFINITIONS.length);
    const flat = JSON.stringify(req.body.messages);
    assert.ok(flat.includes('"tool_use_id":"call_1"'), "tool result matched by id");
    assert.equal(result.toolCalls.length, 2);
    assert.equal(result.toolCalls[0].name, "create_file");
    assert.equal(result.toolCalls[1].name, "run_build");
  });

  it("Anthropic streaming: input_json deltas assembled, usage recorded", async () => {
    requests.length = 0;
    scenario = () => sseRes([
      'data: {"type":"message_start","message":{"usage":{"input_tokens":99}}}\n\n',
      'data: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"t9","name":"edit_file","input":{}}}\n\n',
      'data: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\\"path\\":\\"b.ts\\","}}\n\n',
      'data: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"\\"oldText\\":\\"a\\"}"}}\n\n',
      'data: {"type":"message_delta","usage":{"output_tokens":42}}\n\n',
      'data: {"type":"message_stop"}\n\n',
    ]);
    const result = await providers.invokeModel(budgetedUser, null, model("claude-haiku-4-5"), multiTurn() as never, AGENT_TOOL_DEFINITIONS, async () => undefined);
    assert.equal(result.toolCalls.length, 1);
    assert.equal(result.toolCalls[0].name, "edit_file");
    assert.deepEqual(result.toolCalls[0].arguments, { path: "b.ts", oldText: "a" });
    assert.equal(result.inputTokens, 99);
    assert.equal(result.outputTokens, 42);
  });

  it("Gemini: functionResponse name matches the original call — via toolName and via id lookup (D2)", async () => {
    for (const withToolName of [true, false]) {
      requests.length = 0;
      scenario = () => jsonRes({
        candidates: [{ content: { parts: [
          { functionCall: { name: "list_files", args: {} } },
          { functionCall: { name: "run_build", args: {} } },
        ] } }],
        usageMetadata: { promptTokenCount: 7, candidatesTokenCount: 9 },
      });
      const result = await providers.invokeModel(budgetedUser, null, model("gemini-3.5-flash-lite"), multiTurn(withToolName) as never, AGENT_TOOL_DEFINITIONS);
      const req = lastReq();
      assert.match(req.url, /mock-gemini\.invalid\/v1beta\/models\/gemini-3\.5-flash-lite:generateContent/);
      const contents = req.body.contents as Array<Record<string, unknown>>;
      const fr = contents.flatMap((c) => (c.parts as Array<Record<string, unknown>>)).find((p) => p.functionResponse) as Record<string, unknown>;
      assert.equal((fr.functionResponse as Record<string, unknown>).name, "create_file", withToolName ? "toolName path" : "id lookup path");
      const genCfg = req.body.generationConfig as Record<string, unknown>;
      assert.equal(genCfg.maxOutputTokens, 16384);
      assert.equal(result.toolCalls.length, 2);
      assert.equal(result.toolCalls[0].name, "list_files");
      assert.equal(result.inputTokens, 7);
    }
  });

  it("Gemini streaming: function calls parsed from SSE", async () => {
    requests.length = 0;
    scenario = () => sseRes([
      'data: {"candidates":[{"content":{"parts":[{"text":"hi"},{"functionCall":{"name":"list_files","args":{}}}]}}],"usageMetadata":{"promptTokenCount":11,"candidatesTokenCount":13}}\n\n',
    ]);
    const result = await providers.invokeModel(budgetedUser, null, model("gemini-3.5-flash-lite"), multiTurn() as never, AGENT_TOOL_DEFINITIONS, async () => undefined);
    assert.equal(result.toolCalls.length, 1);
    assert.equal(result.toolCalls[0].name, "list_files");
    assert.equal(result.inputTokens, 11);
    assert.equal(result.outputTokens, 13);
  });

  it("env-key spend is debited against the per-user/provider budget (D3)", async () => {
    requests.length = 0;
    scenario = () => jsonRes({ choices: [{ message: { content: "ok" } }], usage: { prompt_tokens: 100000, completion_tokens: 50000 } });
    await providers.invokeModel(budgetedUser, null, model("gpt-4.1-mini"), [SYS, USR] as never, AGENT_TOOL_DEFINITIONS);
    // gpt-4.1-mini: (100000*0.4 + 50000*1.6)/1e6 = $0.12 -> 12 cents
    const [log] = await db.select().from(schema.modelUsageLogs).where(and(eq(schema.modelUsageLogs.userId, budgetedUser), eq(schema.modelUsageLogs.provider, "openai"))).orderBy(desc(schema.modelUsageLogs.createdAt)).limit(1);
    assert.ok(log, "usage log written for env-key call");
    assert.equal(log.costCents, 12);
    const status = await providers.getProviderStatus(budgetedUser);
    const openai = status.availability.find((a) => a.provider === "openai");
    assert.equal(openai?.source, "environment", "no credential row -> env source");
    assert.ok((openai?.spentCents || 0) >= 12, `aggregated spent counted (got ${openai?.spentCents})`);
    // Push spend over the $10 monthly budget: provider must become ineligible.
    const [filler] = await db.insert(schema.modelUsageLogs).values({ userId: budgetedUser, provider: "openai", model: "gpt-4.1-mini", inputTokens: 0, outputTokens: 0, costCents: 1000, status: "success" }).returning({ id: schema.modelUsageLogs.id });
    try {
      const selection = await providers.selectEligibleModels(budgetedUser, "openai", 5);
      assert.equal(selection.candidates.length, 0);
      assert.match(selection.reason || "", /budget/i);
    } finally {
      await db.delete(schema.modelUsageLogs).where(eq(schema.modelUsageLogs.id, filler.id));
    }
  });

  it("auto selection binds env-key providers under the monthly budget (D3)", async () => {
    const before = await providers.selectEligibleModels(budgetedUser, "auto", 5);
    assert.ok(before.candidates.some((c) => c.provider === "openai"), "env-key openai model eligible in auto before budget exhaustion");
    const [filler] = await db.insert(schema.modelUsageLogs).values({ userId: budgetedUser, provider: "openai", model: "gpt-4.1-mini", inputTokens: 0, outputTokens: 0, costCents: 1000, status: "success" }).returning({ id: schema.modelUsageLogs.id });
    try {
      const after = await providers.selectEligibleModels(budgetedUser, "auto", 5);
      assert.ok(!after.candidates.some((c) => c.provider === "openai"), "env-key openai spend counts against auto eligibility once budget is exhausted");
    } finally {
      await db.delete(schema.modelUsageLogs).where(eq(schema.modelUsageLogs.id, filler.id));
    }
  });

  it("user-key debit path intact: credential spentCents increments (D3 compat)", async () => {
    const [credBefore] = await db.select().from(schema.providerCredentials).where(and(eq(schema.providerCredentials.userId, budgetedUser), eq(schema.providerCredentials.provider, "anthropic"))).limit(1);
    requests.length = 0;
    scenario = () => jsonRes({ content: [{ type: "text", text: "ok" }], usage: { input_tokens: 10000, output_tokens: 5000 } });
    await providers.invokeModel(budgetedUser, null, model("claude-haiku-4-5"), [SYS, USR] as never, AGENT_TOOL_DEFINITIONS);
    // haiku: (10000*1.0 + 5000*5.0)/1e6 = $0.035 -> 4 cents (rounded)
    const [credAfter] = await db.select().from(schema.providerCredentials).where(and(eq(schema.providerCredentials.userId, budgetedUser), eq(schema.providerCredentials.provider, "anthropic"))).limit(1);
    assert.equal((credAfter?.spentCents || 0) - (credBefore?.spentCents || 0), 4);
  });

  it("paid opt-in gate still binds regardless of env keys (req 7)", async () => {
    const auto = await providers.selectEligibleModels(noPaidUser, "auto", 5);
    assert.deepEqual(auto.candidates.map((c) => c.id), ["nexly-local-architect"]);
    const explicit = await providers.selectEligibleModels(noPaidUser, "openai", 5);
    assert.equal(explicit.candidates.length, 0);
    assert.match(explicit.reason || "", /blocked/i);
  });

  it("retry on HTTP 503 then success (existing behaviour intact)", async () => {
    requests.length = 0;
    let calls = 0;
    scenario = () => {
      calls += 1;
      return calls === 1
        ? new Response("upstream busy", { status: 503, headers: { "Content-Type": "text/plain" } })
        : jsonRes({ choices: [{ message: { content: "recovered" } }], usage: { prompt_tokens: 3, completion_tokens: 2 } });
    };
    const result = await providers.invokeModel(budgetedUser, null, model("gpt-4.1-mini"), [SYS, USR] as never, AGENT_TOOL_DEFINITIONS);
    assert.equal(result.text, "recovered");
    assert.equal(requests.length, 2);
  });

  it("circuit breaker is user-scoped, opens after 3 failures, resets; hard failures trip instantly", async () => {
    const u = budgetedUser, m = "gpt-4.1-mini";
    providers.resetCircuitBreaker(u, m);
    providers.recordModelFailure(u, m);
    providers.recordModelFailure(u, m);
    assert.equal(providers.getCircuitState(u, m).open, false);
    providers.recordModelFailure(u, m);
    assert.equal(providers.getCircuitState(u, m).open, true);
    assert.equal(providers.getCircuitState(otherUser, m).open, false, "one user's failures never disable another user");
    providers.resetCircuitBreaker(u, m);
    assert.equal(providers.getCircuitState(u, m).open, false);
    providers.recordModelFailure(u, m, true);
    assert.equal(providers.getCircuitState(u, m).open, true, "hard failure trips the breaker immediately");
    providers.resetCircuitBreaker(u, m);
    assert.equal(providers.getCircuitState(u, m).open, false);
  });

  // ---- F1-F4: classification, persistent cooldowns, isolation, reporting ----
  const kindOf = (e: unknown) => (e as { providerErrorKind?: string })?.providerErrorKind;
  const openAiCredits = () => jsonRes({ error: { message: "You have no credits remaining. Add credits to continue.", type: "insufficient_quota", code: "insufficient_quota" } }, 429);
  const openAiRateLimited = () => jsonRes({ error: { message: "Rate limit reached. Please slow down.", type: "rate_limit_error" } }, 429);
  const anthropicCredits = () => jsonRes({ type: "error", error: { type: "invalid_request_error", message: "Your credit balance is too low to access the Anthropic API." } }, 400);
  const deepseek402 = () => jsonRes({ error: { message: "Insufficient Balance", type: "insufficient_balance" } }, 402);
  const deepseek401 = () => jsonRes({ error: { message: "Authentication Fails, Your api key is invalid", type: "invalid_request_error" } }, 401);
  const gemini404 = () => jsonRes({ error: { code: 404, message: "This model models/gemini-3.5-flash-lite is no longer available to new users.", status: "NOT_FOUND" } }, 404);
  const failAllProviders = (req: CapturedRequest) => {
    if (req.url.includes("mock-openai")) return openAiCredits();
    if (req.url.includes("mock-anthropic")) return anthropicCredits();
    if (req.url.includes("mock-gemini")) return gemini404();
    if (req.url.includes("mock-deepseek")) return deepseek402();
    throw new Error(`unexpected mock url ${req.url}`);
  };
  async function freshBudgetedUser(label: string) {
    const stamp = `${label}-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
    const [u] = await db.insert(schema.users).values({ email: `contract-${stamp}@nexly.local`, name: "Contract Fresh", passwordHash: "x" }).returning({ id: schema.users.id });
    await db.insert(schema.userSettings).values({ userId: u.id, allowPaidModels: true, monthlyBudgetCents: 100000 });
    const [proj] = await db.insert(schema.projects).values({ userId: u.id, name: "Fresh Project", description: "Fresh-user engine test project" }).returning({ id: schema.projects.id });
    return { userId: u.id, projectId: proj.id };
  }

  it("classifier: credit/auth/model failures are non-retryable; rate-limit/server/timeout retry", () => {
    const cases: Array<[string, string, string, boolean]> = [
      ["openai", 'OPENAI HTTP 429: {"error":{"message":"You have no credits remaining"}}', "credit_exhausted", false],
      ["openai", "OPENAI HTTP 429: Rate limit reached", "rate_limited", true],
      ["anthropic", "Anthropic HTTP 400: Your credit balance is too low", "credit_exhausted", false],
      ["deepseek", "DEEPSEEK HTTP 402: Insufficient Balance", "credit_exhausted", false],
      ["deepseek", "DEEPSEEK HTTP 401: Authentication Fails, Your api key is invalid", "auth_invalid", false],
      ["gemini", "Gemini HTTP 404: This model is no longer available to new users", "model_unavailable", false],
      ["openai", "OPENAI HTTP 503: upstream busy", "server_error", true],
      ["openai", "The operation was aborted due to timeout", "timeout", true],
      ["openai", "something odd happened", "unknown", false],
    ];
    for (const [provider, text, kind, retryable] of cases) {
      const got = providers.classifyProviderError(provider, text);
      assert.equal(got.kind, kind, text);
      assert.equal(got.retryable, retryable, text);
    }
  });

  it("summarizeProviderFailures renders classified, actionable lines", () => {
    const lines = providers.summarizeProviderFailures([
      { modelId: "gpt-4.1-mini", label: "GPT-4.1 Mini", kind: "credit_exhausted" },
      { modelId: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite", kind: "model_unavailable" },
      { modelId: "deepseek-chat", label: "DeepSeek Chat", kind: "auth_invalid" },
    ]);
    assert.match(lines[0], /GPT-4\.1 Mini: insufficient credits — add credits/);
    assert.match(lines[1], /model unavailable for this account — select a different model/);
    assert.match(lines[2], /API key rejected — check or replace the API key/);
  });

  it("genuine rate limit (429) IS retried and then succeeds", async () => {
    requests.length = 0;
    let calls = 0;
    scenario = () => {
      calls += 1;
      return calls === 1 ? openAiRateLimited() : jsonRes({ choices: [{ message: { content: "recovered" } }], usage: { prompt_tokens: 3, completion_tokens: 2 } });
    };
    const result = await providers.invokeModel(budgetedUser, null, model("gpt-4.1"), [SYS, USR] as never, AGENT_TOOL_DEFINITIONS);
    assert.equal(result.text, "recovered");
    assert.equal(requests.length, 2);
  });

  it("timeouts are retried once and surface kind=timeout", async () => {
    requests.length = 0;
    scenario = () => { throw new Error("The operation was aborted due to timeout"); };
    await assert.rejects(
      providers.invokeModel(budgetedUser, null, model("gpt-4.1"), [SYS, USR] as never, AGENT_TOOL_DEFINITIONS),
      (e: unknown) => { assert.equal(kindOf(e), "timeout"); return true; },
    );
    assert.equal(requests.length, 2);
  });

  it("OpenAI insufficient-credits 429 is NOT retried (kind=credit_exhausted, 1 attempt)", async () => {
    requests.length = 0;
    scenario = openAiCredits;
    await assert.rejects(
      providers.invokeModel(budgetedUser, null, model("gpt-4.1-mini"), [SYS, USR] as never, AGENT_TOOL_DEFINITIONS),
      (e: unknown) => { assert.equal(kindOf(e), "credit_exhausted"); return true; },
    );
    assert.equal(requests.length, 1);
  });

  it("Anthropic credit-balance 400 and DeepSeek 402/401 are single-attempt hard failures", async () => {
    requests.length = 0;
    scenario = anthropicCredits;
    await assert.rejects(providers.invokeModel(budgetedUser, null, model("claude-haiku-4-5"), [SYS, USR] as never, AGENT_TOOL_DEFINITIONS),
      (e: unknown) => { assert.equal(kindOf(e), "credit_exhausted"); return true; });
    assert.equal(requests.length, 1);
    requests.length = 0;
    scenario = deepseek402;
    await assert.rejects(providers.invokeModel(budgetedUser, null, model("deepseek-chat"), [SYS, USR] as never, AGENT_TOOL_DEFINITIONS),
      (e: unknown) => { assert.equal(kindOf(e), "credit_exhausted"); return true; });
    assert.equal(requests.length, 1);
    requests.length = 0;
    scenario = deepseek401;
    await assert.rejects(providers.invokeModel(budgetedUser, null, model("deepseek-chat"), [SYS, USR] as never, AGENT_TOOL_DEFINITIONS),
      (e: unknown) => { assert.equal(kindOf(e), "auth_invalid"); return true; });
    assert.equal(requests.length, 1);
  });

  it("Gemini 404 on gemini-3.5-flash-lite is a single-attempt model_unavailable", async () => {
    requests.length = 0;
    scenario = gemini404;
    await assert.rejects(providers.invokeModel(budgetedUser, null, model("gemini-3.5-flash-lite"), [SYS, USR] as never, AGENT_TOOL_DEFINITIONS),
      (e: unknown) => { assert.equal(kindOf(e), "model_unavailable"); return true; });
    assert.equal(requests.length, 1);
    assert.match(lastReq().url, /models\/gemini-3\.5-flash-lite:generateContent/);
  });

  it("hard-failure cooldown excludes the model for its owner only and expires", async () => {
    // budgetedUser hard-failed gpt-4.1-mini (credits) in the test above.
    const explicit = await providers.selectEligibleModels(budgetedUser, "openai", 5);
    assert.equal(explicit.candidates.length, 0);
    assert.match(explicit.reason || "", /temporarily unavailable.*insufficient credits/);
    const autoOwner = await providers.selectEligibleModels(budgetedUser, "auto", 5);
    assert.ok(!autoOwner.candidates.some((c) => c.id === "gpt-4.1-mini"), "owner auto-selection excludes cooled model");
    const autoOther = await providers.selectEligibleModels(otherUser, "auto", 5);
    assert.ok(autoOther.candidates.some((c) => c.id === "gpt-4.1-mini"), "other user unaffected (isolation)");
    assert.equal(providers.getCircuitState(budgetedUser, "gpt-4.1-mini").open, true);
    assert.equal(providers.getCircuitState(otherUser, "gpt-4.1-mini").open, false);
    // Expire the persistent cooldown (backdate the owner's error rows
    // beyond the 15-minute window) + simulate in-memory expiry.
    await db.update(schema.modelUsageLogs)
      .set({ createdAt: new Date(Date.now() - 16 * 60_000) })
      .where(and(eq(schema.modelUsageLogs.userId, budgetedUser), eq(schema.modelUsageLogs.model, "gpt-4.1-mini"), eq(schema.modelUsageLogs.status, "error")));
    providers.resetCircuitBreaker(budgetedUser, "gpt-4.1-mini");
    const recovered = await providers.selectEligibleModels(budgetedUser, "openai", 5);
    assert.ok(recovered.candidates.some((c) => c.id === "gpt-4.1-mini"), "model eligible again after cooldown expiry");
  });

  it("Gemini thoughtSignature is captured from responses and echoed on the next turn", async () => {
    requests.length = 0;
    scenario = () => jsonRes({
      candidates: [{ content: { parts: [
        { functionCall: { name: "list_files", args: {} }, thoughtSignature: "sig-abc-123" },
      ] } }],
      usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 6 },
    });
    const first = await providers.invokeModel(otherUser, null, model("gemini-3.5-flash-lite"), [SYS, USR] as never, AGENT_TOOL_DEFINITIONS);
    assert.equal(first.toolCalls.length, 1);
    assert.equal(first.toolCalls[0].thoughtSignature, "sig-abc-123");
    scenario = () => jsonRes({ candidates: [{ content: { parts: [{ text: "done" }] } }], usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 2 } });
    const turn2 = [SYS, USR,
      { role: "assistant", content: "", toolCalls: [{ id: first.toolCalls[0].id, name: "list_files", arguments: {}, thoughtSignature: "sig-abc-123" }] },
      { role: "tool", toolCallId: first.toolCalls[0].id, toolName: "list_files", content: "src/App.tsx" }] as Msg[];
    await providers.invokeModel(otherUser, null, model("gemini-3.5-flash-lite"), turn2 as never, AGENT_TOOL_DEFINITIONS);
    const contents = lastReq().body.contents as Array<Record<string, unknown>>;
    const modelPart = contents.flatMap((c) => (c.parts as Array<Record<string, unknown>>)).find((p) => p.functionCall) as Record<string, unknown>;
    assert.equal(modelPart.thoughtSignature, "sig-abc-123");
  });

  it("engine BUILD with every provider hard-failing reports classified summary and changes no files", async () => {
    const [proj] = await db.insert(schema.projects).values({ userId: otherUser, name: "Bakery Site", description: "A bakery website" }).returning({ id: schema.projects.id });
    const events: Array<{ type: string; message: string }> = [];
    scenario = (req) => {
      if (req.url.includes("mock-openai")) return openAiCredits();
      if (req.url.includes("mock-anthropic")) return anthropicCredits();
      if (req.url.includes("mock-gemini")) return gemini404();
      if (req.url.includes("mock-deepseek")) return deepseek402();
      throw new Error(`unexpected mock url ${req.url}`);
    };
    try {
      const result = await engine.runAgentSession({
        userId: otherUser, projectId: proj.id, prompt: "Build a bakery website with a menu",
        mode: "build", preference: "auto",
        onEvent: (e: { type: string; message: string }) => { events.push(e); },
      });
      assert.equal(result.changedPaths.length, 0);
      assert.match(result.message, /All configured external providers failed/);
      assert.match(result.message, /insufficient credits — add credits to the provider account or select another model/);
      assert.match(result.message, /model unavailable for this account/);
      assert.ok(events.some((e) => e.type === "error"), "error event emitted for all-failed build");
      assert.ok(
        events.filter((e) => e.type === "fallback").every((e) => !e.message.includes("platform.openai") && !e.message.includes("credit balance is too low")),
        "UI feed carries classifications, not raw provider bodies",
      );
    } finally {
      await db.delete(schema.projects).where(eq(schema.projects.id, proj.id)).catch(() => undefined);
    }
  });

  it("engine CHAT: external failures emit exactly one classified error event; local answer is not reported as failed", async () => {
    const { userId, projectId } = await freshBudgetedUser("chat");
    const events: Array<{ type: string; message: string }> = [];
    scenario = failAllProviders;
    try {
      const result = await engine.runAgentSession({
        userId, projectId, prompt: "What files exist in this project?",
        mode: "chat", preference: "auto",
        onEvent: (e: { type: string; message: string }) => { events.push(e); },
      });
      const errorEvents = events.filter((e) => e.type === "error");
      assert.equal(errorEvents.length, 1, "exactly one classified error event (no duplicates)");
      assert.match(errorEvents[0].message, /External providers failed — this answer was produced by NEXLY Local Architect instead:/);
      assert.match(errorEvents[0].message, /insufficient credits/);
      assert.match(errorEvents[0].message, /model unavailable for this account/);
      assert.ok(!/Local Architect failed/.test(errorEvents[0].message), "local fallback must not be reported as failed");
      assert.match(result.message, /External provider failures/);
      assert.equal(result.changedPaths.length, 0);
    } finally {
      await db.delete(schema.users).where(eq(schema.users.id, userId)).catch(() => undefined);
    }
  });

  it("engine BUILD with no file changes emits exactly one classified error event alongside the honest partial answer", async () => {
    const { userId, projectId } = await freshBudgetedUser("buildpartial");
    const events: Array<{ type: string; message: string }> = [];
    scenario = (req) => {
      if (req.url.includes("mock-anthropic")) return jsonRes({ content: [{ type: "text", text: "Here is a partial text answer without tool calls." }], usage: { input_tokens: 10, output_tokens: 5 } });
      return failAllProviders(req);
    };
    try {
      const result = await engine.runAgentSession({
        userId, projectId, prompt: "Build a bakery website with a menu",
        mode: "build", preference: "gpt-4.1",
        onEvent: (e: { type: string; message: string }) => { events.push(e); },
      });
      const errorEvents = events.filter((e) => e.type === "error");
      assert.equal(errorEvents.length, 1, "exactly one classified error event (no duplicates)");
      assert.match(errorEvents[0].message, /External provider failures \(no verified build ran\):/);
      assert.match(errorEvents[0].message, /GPT-4\.1: insufficient credits — add credits to the provider account or select another model/);
      assert.ok(!/Local Architect failed/.test(errorEvents[0].message), "fallback path must not be reported as failed");
      assert.match(result.message, /I did not change any project files/);
      assert.match(result.message, /Provider failures:/);
      assert.equal(result.changedPaths.length, 0);
    } finally {
      await db.delete(schema.users).where(eq(schema.users.id, userId)).catch(() => undefined);
    }
  });
});
