// Web-search regression tests (mocked fetch, NO paid calls).
// "search about <person>" in CHAT must reach the web_search tool and
// answer from results with citations — never the old "I don't have
// access to search" reply, and never trapped in the tool-less
// conversational branch. Casual chat ("today there is a special
// day", "tell me how can i eat apple") stays conversational.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

process.env.DATABASE_URL ||= "postgresql://postgres:postgres@127.0.0.1:5433/postgres";
process.env.SESSION_SECRET ||= "unit-test-secret";
process.env.NEXLY_OPENAI_BASE_URL = "https://mock-openai.invalid/v1";
process.env.NEXLY_DEEPSEEK_BASE_URL = "https://mock-deepseek.invalid/v1";
process.env.NEXLY_ANTHROPIC_BASE_URL = "https://mock-anthropic.invalid";
process.env.NEXLY_GEMINI_BASE_URL = "https://mock-gemini.invalid";

const intent = await import("../src/lib/agent/intent.ts");
const webSearch = await import("../src/lib/agent/web-search.ts");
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

// ---------- mocked fetch (provider + search endpoints) ----------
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
function requestHasTools(req: CapturedRequest): boolean {
  return Array.isArray(req.body.tools) && (req.body.tools as unknown[]).length > 0;
}

// Realistic DuckDuckGo Lite fixture: redirect-wrapped link, HTML
// entities, markup inside the snippet, a direct link, and a duplicate.
const LITE_FIXTURE = `<html><body><table>
<tr><td valign="top"><a rel="nofollow" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.org%2Fomrajsinh-ravalji&amp;rut=abc123" class='result-link'>Omrajsinh Ravalji &amp; biography</a></td></tr>
<tr><td class='result-snippet'>Omrajsinh Ravalji is known for <b>community work</b> in Gujarat &amp; beyond.</td></tr>
<tr><td valign="top"><a rel="nofollow" href="https://example.org/news/story" class='result-link'>News story about Ravalji</a></td></tr>
<tr><td class='result-snippet'>Latest updates and background from the news desk.</td></tr>
<tr><td valign="top"><a rel="nofollow" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.org%2Fomrajsinh-ravalji&amp;rut=xyz" class='result-link'>Duplicate entry</a></td></tr>
</table></body></html>`;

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
  const [u] = await db.insert(schema.users).values({ email: `websearch-${stamp}@nexly.local`, name: "Search Test", passwordHash: "x" }).returning({ id: schema.users.id });
  await db.insert(schema.userSettings).values({ userId: u.id, allowPaidModels: true, monthlyBudgetCents: 100000 });
  const [proj] = await db.insert(schema.projects).values({ userId: u.id, name: "Search Project", description: "Web search test project" }).returning({ id: schema.projects.id });
  return { userId: u.id, projectId: proj.id };
}
async function cleanup(userId: string) {
  await db.delete(schema.users).where(eq(schema.users.id, userId)).catch(() => undefined);
}

describe("DuckDuckGo Lite parser", () => {
  it("decodes redirect URLs, strips markup/entities, dedupes, and pairs snippets", () => {
    const results = webSearch.parseDuckDuckGoLiteHtml(LITE_FIXTURE);
    assert.equal(results.length, 2);
    assert.equal(results[0].url, "https://example.org/omrajsinh-ravalji");
    assert.equal(results[0].title, "Omrajsinh Ravalji & biography");
    assert.match(results[0].snippet, /community work/);
    assert.ok(!results[0].snippet.includes("<b>"));
    assert.equal(results[1].url, "https://example.org/news/story");
    assert.match(results[1].snippet, /news desk/);
  });

  it("respects the max-results limit", () => {
    assert.equal(webSearch.parseDuckDuckGoLiteHtml(LITE_FIXTURE, 1).length, 1);
  });
});

describe("searchWeb (mocked fetchFn)", () => {
  it("queries DuckDuckGo Lite with the encoded query and returns parsed results", async () => {
    const urls: string[] = [];
    const outcome = await webSearch.searchWeb("OMRAJSINH RAVALJI", {
      fetchFn: async (url) => {
        urls.push(url);
        return new Response(LITE_FIXTURE, { status: 200, headers: { "Content-Type": "text/html" } });
      },
    });
    assert.equal(outcome.source, "duckduckgo-lite");
    assert.equal(outcome.results.length, 2);
    assert.ok(urls[0].includes("lite.duckduckgo.com/lite/?q=OMRAJSINH%20RAVALJI"), urls[0]);
  });

  it("falls back to the Instant Answer API when Lite returns nothing", async () => {
    const outcome = await webSearch.searchWeb("Omrajsinh Ravalji", {
      fetchFn: async (url) => url.includes("lite.duckduckgo.com")
        ? new Response("<html><body>No results</body></html>", { status: 200 })
        : jsonRes({
            Heading: "Omrajsinh Ravalji",
            AbstractURL: "https://example.org/wiki",
            AbstractText: "Omrajsinh Ravalji is a community figure from Gujarat.",
            RelatedTopics: [{ Text: "Gujarat community work - Wikipedia", FirstURL: "https://example.org/gujarat" }],
          }),
    });
    assert.equal(outcome.source, "duckduckgo-instant-answer");
    assert.equal(outcome.results[0].url, "https://example.org/wiki");
    assert.match(outcome.results[0].snippet, /Gujarat/);
  });

  it("returns an honest empty outcome (not invented results) when both sources are empty", async () => {
    const outcome = await webSearch.searchWeb("nothing matches this", {
      fetchFn: async (url) => url.includes("lite.duckduckgo.com")
        ? new Response("<html></html>", { status: 200 })
        : jsonRes({}),
    });
    assert.equal(outcome.source, "none");
    assert.equal(outcome.results.length, 0);
  });

  it("throws a classified unavailable error when both sources fail", async () => {
    await assert.rejects(
      webSearch.searchWeb("anything", { fetchFn: async () => { throw new Error("network down"); } }),
      /unavailable/,
    );
  });
});

describe("search intent routing", () => {
  const cases: Array<[string, string | null]> = [
    ["search about OMRAJSINH RAVALJI", null],
    ["Search the web for the latest React version", null],
    ["look up the weather in Vadodara today", null],
    ["What is the latest news about ISRO?", null],
    ["search online for birthday gift ideas", null],
    ["hi, please search about ISRO", null],
    // Regressions: ordinary conversation stays conversational.
    ["today there is a special day", "casual"],
    ["tell me how can i eat apple", "casual"],
    ["What is the capital of France?", "casual"],
  ];
  for (const [prompt, expected] of cases) {
    it(`classifies ${JSON.stringify(prompt)} -> ${expected ?? "normal (tool) flow"}`, () => {
      const got = intent.classifyConversationalIntent(prompt);
      assert.equal(got?.category ?? null, expected);
    });
  }

  it("isWebSearchRequest detects search requests only", () => {
    assert.equal(intent.isWebSearchRequest("search about OMRAJSINH RAVALJI"), true);
    assert.equal(intent.isWebSearchRequest("today there is a special day"), false);
    assert.equal(intent.isWebSearchRequest("tell me how can i eat apple"), false);
  });
});

describe("engine web search handling (mocked fetch)", { skip: dbOk ? false : "local DB unavailable" }, () => {
  async function runChat(fixture: { userId: string; projectId: string }, prompt: string, preference = "openai") {
    const events: Array<{ type: string; message: string }> = [];
    const result = await engine!.runAgentSession({
      userId: fixture.userId, projectId: fixture.projectId, prompt, mode: "chat", preference,
      onEvent: (e: { type: string; message: string }) => { events.push(e); },
    });
    return { result, events };
  }

  it("CHAT search request: web_search offered + executed, results fed back, answer cites sources", async () => {
    const fx = await freshProject("search-chat");
    requests.length = 0;
    let providerCalls = 0;
    let ddgCalls = 0;
    scenario = (req) => {
      if (req.url.includes("duckduckgo.com")) {
        ddgCalls += 1;
        return new Response(LITE_FIXTURE, { status: 200, headers: { "Content-Type": "text/html" } });
      }
      providerCalls += 1;
      return providerCalls === 1
        ? providerToolCall(req, "web_search", { query: "OMRAJSINH RAVALJI" })
        : providerText(req, "According to the web results, Omrajsinh Ravalji is known for community work in Gujarat. Source: https://example.org/omrajsinh-ravalji");
    };
    try {
      const { result, events } = await runChat(fx, "search about OMRAJSINH RAVALJI");
      const providerRequests = requests.filter((r) => r.url.includes("mock-"));
      assert.ok(requestHasTools(providerRequests[0]), "tools offered (search not trapped in conversational branch)");
      const firstFlat = JSON.stringify(providerRequests[0].body);
      assert.ok(firstFlat.includes("web_search"), "web_search tool definition offered");
      assert.ok(firstFlat.includes("use web_search and answer from its results"), "search instruction present");
      assert.ok(events.some((e) => e.type === "tool" && e.message.includes("web_search") && e.message.includes("ok")), "web_search executed successfully");
      assert.equal(ddgCalls, 1, "search backend called once");
      assert.ok(JSON.stringify(providerRequests[1].body).includes("example.org/omrajsinh-ravalji"), "search results fed back to the model");
      assert.match(result.message, /example\.org\/omrajsinh-ravalji/, "final answer cites the source URL");
      assert.ok(!/don't have access to .*search|no access to real-time search/i.test(result.message), "never claims search is unavailable when it ran");
      assert.equal(result.changedPaths.length, 0);
    } finally { await cleanup(fx.userId); }
  });

  it("CHAT search request with provider failing: honest Local Architect fallback, exactly one classified error event", async () => {
    const fx = await freshProject("search-fail");
    requests.length = 0;
    scenario = (req) => jsonRes({ error: { message: "You have no credits remaining", type: "insufficient_quota" } }, 429);
    try {
      const { result, events } = await runChat(fx, "search about OMRAJSINH RAVALJI");
      assert.match(result.message, /Web search needs an external AI provider/);
      assert.match(result.message, /cannot browse the web/);
      assert.ok(!result.message.includes("Project Context"), "no project summary for a search request");
      const errorEvents = events.filter((e) => e.type === "error");
      assert.equal(errorEvents.length, 1);
      assert.match(errorEvents[0].message, /External providers failed — this answer was produced by NEXLY Local Architect instead:/);
      assert.equal(result.changedPaths.length, 0);
    } finally { await cleanup(fx.userId); }
  });
});
