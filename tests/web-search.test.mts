// Firecrawl web-search regression tests (mocked fetch, NO paid calls).
// Firecrawl is the ONLY search provider: searchWeb/scrapeWebpage must
// call api.firecrawl.dev/v2 with the server key, map errors honestly
// (auth / credits / rate limit / timeout / abort), and fail with a
// clear configuration error when FIRECRAWL_API_KEY is missing —
// never silently falling back to another provider.
// Engine-level: entity questions ("Who is OMRAJSINH RAVALJI?") must
// reach the tools (web_search/web_scrape offered) and answer from
// Firecrawl results with citations.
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
const tools = await import("../src/lib/agent/tools.ts");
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

// ---------- mocked fetch (provider + Firecrawl endpoints) ----------
interface CapturedRequest { url: string; body: Record<string, unknown>; headers?: Record<string, string> }
const requests: CapturedRequest[] = [];
let scenario: (req: CapturedRequest) => Response = () => { throw new Error("no scenario set"); };
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: unknown, init?: { body?: string; headers?: Record<string, string> }) => {
  const req: CapturedRequest = { url: String(url), body: init?.body ? JSON.parse(init.body) : {}, headers: init?.headers };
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

// Firecrawl /v2/search fixture: HTML entities/markup to sanitize, a
// duplicate URL, a javascript: URL to drop, and a markdown-only result.
const FIRECRAWL_SEARCH_FIXTURE = {
  success: true,
  data: {
    web: [
      { title: "Omrajsinh Ravalji — Developer &amp; Creator", description: "Omrajsinh Ravalji is a developer from <b>Vadodara</b>, Gujarat building AI tools.", url: "https://example.org/omrajsinh-ravalji" },
      { title: "News story", description: "Latest updates and background.", url: "https://example.org/news/story" },
      { title: "Duplicate entry", description: "same url again", url: "https://example.org/omrajsinh-ravalji" },
      { title: "Evil", description: "bad", url: "javascript:alert(1)" },
      { title: "Markdown only", url: "https://example.org/markdown-only", markdown: "# Heading\n\nSome   readable content here." },
    ],
  },
};

const FIRECRAWL_SCRAPE_FIXTURE = {
  success: true,
  data: {
    markdown: "# Omrajsinh Ravalji\n\nVadodara-based developer building AI tools.\n\n## Work\nCreator of NEXLY.",
    metadata: {
      title: "Omrajsinh Ravalji",
      description: "Developer from Vadodara, Gujarat.",
      sourceURL: "https://example.org/omrajsinh-ravalji",
      url: "https://example.org/omrajsinh-ravalji",
      statusCode: 200,
    },
  },
};

const ENV_KEYS = ["OPENAI_API_KEY", "DEEPSEEK_API_KEY", "ANTHROPIC_API_KEY", "GEMINI_API_KEY", "FIRECRAWL_API_KEY"] as const;
before(async () => {
  if (!dbOk) return;
  for (const k of ENV_KEYS) process.env[k] = k === "FIRECRAWL_API_KEY" ? "fc-test-key" : `test-${k.toLowerCase()}-key`;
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

type MockInit = { signal?: AbortSignal; headers?: Record<string, string>; method?: string; body?: string; redirect?: string };
function recordingFetch(responder: (call: { url: string; init?: MockInit }) => Response | Promise<Response>) {
  const calls: Array<{ url: string; init?: MockInit }> = [];
  const fetchFn = async (url: string, init?: MockInit) => {
    const call = { url: String(url), init };
    calls.push(call);
    return responder(call);
  };
  return { calls, fetchFn };
}
function fcError(status: number, error: string): Response {
  return jsonRes({ success: false, error }, status);
}
const hangUntilAbort = (call: { init?: MockInit }) => new Promise<Response>((_resolve, reject) => {
  call.init?.signal?.addEventListener("abort", () => reject(new Error("aborted by signal")), { once: true });
});
const dummyProject = {} as unknown as Parameters<typeof tools.executeAgentTool>[0];

describe("Firecrawl search response parsing", () => {
  it("maps web results, sanitizes HTML/entities, dedupes, drops non-http(s), uses markdown fallback snippet", () => {
    const results = webSearch.parseFirecrawlSearchResults(FIRECRAWL_SEARCH_FIXTURE);
    assert.equal(results.length, 3);
    assert.equal(results[0].url, "https://example.org/omrajsinh-ravalji");
    assert.equal(results[0].title, "Omrajsinh Ravalji — Developer & Creator");
    assert.match(results[0].snippet, /Vadodara/);
    assert.ok(!results[0].snippet.includes("<b>"));
    assert.equal(results[1].url, "https://example.org/news/story");
    assert.match(results[2].snippet, /readable content/);
  });

  it("respects the max-results limit and tolerates malformed payloads", () => {
    assert.equal(webSearch.parseFirecrawlSearchResults(FIRECRAWL_SEARCH_FIXTURE, 1).length, 1);
    assert.deepEqual(webSearch.parseFirecrawlSearchResults({ success: true }), []);
    assert.deepEqual(webSearch.parseFirecrawlSearchResults(null), []);
    assert.deepEqual(webSearch.parseFirecrawlSearchResults({ data: { web: "nope" } }), []);
  });
});

describe("searchWeb via Firecrawl (mocked fetchFn)", () => {
  it("POSTs to /v2/search with Bearer auth and the documented body; returns firecrawl outcome", async () => {
    const { calls, fetchFn } = recordingFetch(() => jsonRes(FIRECRAWL_SEARCH_FIXTURE));
    const outcome = await webSearch.searchWeb("OMRAJSINH RAVALJI", { apiKey: "fc-unit-key", fetchFn });
    assert.equal(outcome.source, "firecrawl");
    assert.equal(outcome.results.length, 3);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://api.firecrawl.dev/v2/search");
    assert.equal(calls[0].init?.method, "POST");
    assert.equal(calls[0].init?.headers?.Authorization, "Bearer fc-unit-key");
    const body = JSON.parse(calls[0].init?.body || "{}") as Record<string, unknown>;
    assert.equal(body.query, "OMRAJSINH RAVALJI");
    assert.equal(body.limit, 5);
    assert.deepEqual(body.sources, [{ type: "web" }]);
  });

  it("empty web results → source none, no error", async () => {
    const { fetchFn } = recordingFetch(() => jsonRes({ success: true, data: { web: [] } }));
    const outcome = await webSearch.searchWeb("obscure query", { apiKey: "fc-x", fetchFn });
    assert.deepEqual(outcome.results, []);
    assert.equal(outcome.source, "none");
  });

  it("missing API key → WebSearchConfigError with ZERO network calls (injected fetchFn never reads env)", async () => {
    const saved = process.env.FIRECRAWL_API_KEY;
    process.env.FIRECRAWL_API_KEY = "fc-env-should-be-ignored";
    try {
      const { calls, fetchFn } = recordingFetch(() => jsonRes(FIRECRAWL_SEARCH_FIXTURE));
      await assert.rejects(
        webSearch.searchWeb("anything", { fetchFn }),
        (e: unknown) => e instanceof webSearch.WebSearchConfigError && /FIRECRAWL_API_KEY/.test((e as Error).message),
      );
      assert.equal(calls.length, 0);
      await assert.rejects(webSearch.searchWeb("anything", { apiKey: "   ", fetchFn }), webSearch.WebSearchConfigError);
      assert.equal(calls.length, 0);
    } finally {
      if (saved === undefined) delete process.env.FIRECRAWL_API_KEY; else process.env.FIRECRAWL_API_KEY = saved;
    }
  });

  it("maps Firecrawl errors distinctly: 401 auth, 402 credits, 429 rate limit, 500 upstream, success:false, malformed JSON", async () => {
    const cases: Array<{ responder: () => Response; pattern: RegExp }> = [
      { responder: () => fcError(401, "Unauthorized"), pattern: /authentication failed.*FIRECRAWL_API_KEY/i },
      { responder: () => fcError(402, "Insufficient credits"), pattern: /insufficient Firecrawl credits/i },
      { responder: () => fcError(429, "Too many requests"), pattern: /rate limited \(HTTP 429\)/i },
      { responder: () => fcError(500, "boom"), pattern: /upstream unavailable \(HTTP 500\)/i },
      { responder: () => fcError(400, "bad query"), pattern: /request rejected \(HTTP 400\)/i },
      { responder: () => jsonRes({ success: false, error: "weird failure" }), pattern: /request rejected/i },
      { responder: () => new Response("<not json>", { status: 200 }), pattern: /unreadable response/i },
    ];
    for (const c of cases) {
      const { calls, fetchFn } = recordingFetch(c.responder);
      await assert.rejects(webSearch.searchWeb("anything", { apiKey: "fc-x", fetchFn }), c.pattern);
      assert.equal(calls.length, 1, "exactly one Firecrawl call per search (no silent retries/fallbacks)");
    }
  });

  it("times out with a clear message", async () => {
    const { calls, fetchFn } = recordingFetch(hangUntilAbort);
    await assert.rejects(webSearch.searchWeb("slow", { apiKey: "fc-x", fetchFn, timeoutMs: 40 }), /timed out after 40ms/i);
    assert.equal(calls.length, 1);
  });

  it("honors caller abort mid-flight (exactly one call) and pre-aborted signals (zero calls)", async () => {
    const controller = new AbortController();
    const { calls, fetchFn } = recordingFetch(hangUntilAbort);
    const promise = webSearch.searchWeb("slow", { apiKey: "fc-x", fetchFn, signal: controller.signal });
    setTimeout(() => controller.abort(), 10);
    await assert.rejects(promise, /aborted/i);
    assert.equal(calls.length, 1);

    const pre = new AbortController();
    pre.abort();
    const second = recordingFetch(hangUntilAbort);
    await assert.rejects(webSearch.searchWeb("slow", { apiKey: "fc-x", fetchFn: second.fetchFn, signal: pre.signal }), /aborted/i);
    assert.equal(second.calls.length, 0);
  });

  it("refuses credential-shaped queries before any network call", async () => {
    const { calls, fetchFn } = recordingFetch(() => jsonRes(FIRECRAWL_SEARCH_FIXTURE));
    await assert.rejects(webSearch.searchWeb("api_key=sk-abcdefgh123456", { apiKey: "fc-x", fetchFn }), /Refused/);
    assert.equal(calls.length, 0);
    await assert.rejects(webSearch.searchWeb("   ", { apiKey: "fc-x", fetchFn }), /Search query is required/);
    assert.equal(calls.length, 0);
  });
});

describe("scrapeWebpage via Firecrawl (mocked fetchFn)", () => {
  it("POSTs to /v2/scrape with markdown + onlyMainContent and returns title/description/url/markdown", async () => {
    const { calls, fetchFn } = recordingFetch(() => jsonRes(FIRECRAWL_SCRAPE_FIXTURE));
    const outcome = await webSearch.scrapeWebpage("https://example.org/omrajsinh-ravalji", { apiKey: "fc-x", fetchFn });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://api.firecrawl.dev/v2/scrape");
    assert.equal(calls[0].init?.headers?.Authorization, "Bearer fc-x");
    const body = JSON.parse(calls[0].init?.body || "{}") as Record<string, unknown>;
    assert.equal(body.url, "https://example.org/omrajsinh-ravalji");
    assert.deepEqual(body.formats, ["markdown"]);
    assert.equal(body.onlyMainContent, true);
    assert.equal(outcome.url, "https://example.org/omrajsinh-ravalji");
    assert.equal(outcome.title, "Omrajsinh Ravalji");
    assert.match(outcome.description, /Vadodara/);
    assert.match(outcome.markdown, /Vadodara-based developer/);
    assert.equal(outcome.truncated, false);
    assert.equal(outcome.statusCode, 200);
  });

  it("caps very long markdown and flags truncation", async () => {
    const big = { success: true, data: { markdown: "x".repeat(20_000), metadata: { sourceURL: "https://example.org/big" } } };
    const { fetchFn } = recordingFetch(() => jsonRes(big));
    const outcome = await webSearch.scrapeWebpage("https://example.org/big", { apiKey: "fc-x", fetchFn });
    assert.equal(outcome.markdown.length, 12_000);
    assert.equal(outcome.truncated, true);
  });

  it("rejects unsafe scrape targets with ZERO network calls", async () => {
    const unsafe = [
      "http://127.0.0.1/admin",
      "http://10.0.0.5/",
      "http://172.16.0.9/",
      "http://[::1]/",
      "http://169.254.169.254/latest/meta-data/",
      "http://2130706433/", // decimal IPv4 → normalized to 127.0.0.1 by the URL parser
      "https://user:pass@example.org/",
      "ftp://example.org/file",
      "javascript:alert(1)",
      "http://localhost:3000/",
      "https://printer.local/",
      "https://service.internal/",
      "not a url",
    ];
    for (const url of unsafe) {
      const { calls, fetchFn } = recordingFetch(() => jsonRes(FIRECRAWL_SCRAPE_FIXTURE));
      await assert.rejects(webSearch.scrapeWebpage(url, { apiKey: "fc-x", fetchFn }), /Invalid or unsafe URL/);
      assert.equal(calls.length, 0, `no network call for ${url}`);
      assert.equal(webSearch.validateScrapeUrl(url), null, url);
    }
    assert.equal(webSearch.validateScrapeUrl("https://example.org/page?q=1"), "https://example.org/page?q=1");
  });

  it("missing key → WebSearchConfigError (zero calls); 402 → credits error propagates", async () => {
    const missing = recordingFetch(() => jsonRes(FIRECRAWL_SCRAPE_FIXTURE));
    await assert.rejects(webSearch.scrapeWebpage("https://example.org/x", { fetchFn: missing.fetchFn }), webSearch.WebSearchConfigError);
    assert.equal(missing.calls.length, 0);

    const broke = recordingFetch(() => fcError(402, "Insufficient credits"));
    await assert.rejects(webSearch.scrapeWebpage("https://example.org/x", { apiKey: "fc-x", fetchFn: broke.fetchFn }), /insufficient Firecrawl credits/i);
    assert.equal(broke.calls.length, 1);
  });
});

describe("IP classifier spot checks (scrape URL guard)", () => {
  it("classifies private/reserved vs public literals, representation-independently", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "fe80::1"]) {
      assert.equal(webSearch.isPrivateOrReservedIp(ip), true, ip);
    }
    for (const ip of ["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111", "192.0.0.9"]) {
      assert.equal(webSearch.isPrivateOrReservedIp(ip), false, ip);
    }
  });
});

describe("intent classification (search routing)", () => {
  it("isWebSearchRequest detects search + named-entity questions only", () => {
    assert.equal(intent.isWebSearchRequest("search about OMRAJSINH RAVALJI"), true);
    assert.equal(intent.isWebSearchRequest("Who is OMRAJSINH RAVALJI?"), true);
    assert.equal(intent.isWebSearchRequest("who is omrajsinh ravalji?"), true);
    assert.equal(intent.isWebSearchRequest("What is the capital of France?"), true);
    assert.equal(intent.isWebSearchRequest("today there is a special day"), false);
    assert.equal(intent.isWebSearchRequest("tell me how can i eat apple"), false);
    assert.equal(intent.isWebSearchRequest("Who are you?"), false);
    assert.equal(intent.isWebSearchRequest("read https://example.org/page and tell me about it"), true);
  });

  it("entity questions are NOT conversational; capability small-talk still is", () => {
    assert.equal(intent.classifyConversationalIntent("Who is OMRAJSINH RAVALJI?"), null);
    assert.equal(intent.classifyConversationalIntent("What is the capital of France?"), null);
    assert.equal(intent.classifyConversationalIntent("Who are you?")?.category, "capability");
    assert.equal(intent.classifyConversationalIntent("Read https://example.org/page and tell me about it"), null);
  });
});

describe("agent tools (web_search / web_scrape, mocked global fetch)", () => {
  it("web_search executes Firecrawl and returns firecrawl-sourced JSON results", async () => {
    requests.length = 0;
    scenario = (req) => req.url.includes("api.firecrawl.dev/v2/search")
      ? jsonRes(FIRECRAWL_SEARCH_FIXTURE)
      : new Response("unexpected url: " + req.url, { status: 500 });
    const result = await tools.executeAgentTool(dummyProject, "web_search", { query: "OMRAJSINH RAVALJI" });
    assert.equal(result.ok, true);
    assert.ok(result.output.includes('"source":"firecrawl"'), result.output.slice(0, 200));
    assert.ok(result.output.includes("https://example.org/omrajsinh-ravalji"));
    const fc = requests.filter((r) => r.url.includes("api.firecrawl.dev"));
    assert.equal(fc.length, 1);
    assert.equal(fc[0].headers?.Authorization, "Bearer fc-test-key");
  });

  it("web_search refuses secret-like queries at the tool layer (zero Firecrawl calls)", async () => {
    requests.length = 0;
    scenario = () => { throw new Error("network must not be called"); };
    const result = await tools.executeAgentTool(dummyProject, "web_search", { query: "api_key=sk-abcdefgh123456" });
    assert.equal(result.ok, false);
    assert.match(result.output, /refused/i);
    assert.equal(requests.length, 0);
  });

  it("missing FIRECRAWL_API_KEY → clear not-configured tool error (zero calls)", async () => {
    requests.length = 0;
    scenario = () => { throw new Error("network must not be called"); };
    const saved = process.env.FIRECRAWL_API_KEY;
    delete process.env.FIRECRAWL_API_KEY;
    try {
      const search = await tools.executeAgentTool(dummyProject, "web_search", { query: "OMRAJSINH RAVALJI" });
      assert.equal(search.ok, false);
      assert.match(search.output, /not configured on this server \(FIRECRAWL_API_KEY is not set\)/);
      const scrape = await tools.executeAgentTool(dummyProject, "web_scrape", { url: "https://example.org/page" });
      assert.equal(scrape.ok, false);
      assert.match(scrape.output, /not configured/);
      assert.equal(requests.length, 0);
    } finally {
      if (saved !== undefined) process.env.FIRECRAWL_API_KEY = saved;
    }
  });

  it("web_scrape returns page content JSON; unsafe URLs are refused at the tool layer", async () => {
    requests.length = 0;
    scenario = (req) => req.url.includes("api.firecrawl.dev/v2/scrape")
      ? jsonRes(FIRECRAWL_SCRAPE_FIXTURE)
      : new Response("unexpected url: " + req.url, { status: 500 });
    const ok = await tools.executeAgentTool(dummyProject, "web_scrape", { url: "https://example.org/omrajsinh-ravalji" });
    assert.equal(ok.ok, true);
    assert.ok(ok.output.includes("Vadodara-based developer"));
    assert.ok(ok.output.includes('https://example.org/omrajsinh-ravalji'));

    const bad = await tools.executeAgentTool(dummyProject, "web_scrape", { url: "http://169.254.169.254/latest/meta-data/" });
    assert.equal(bad.ok, false);
    assert.match(bad.output, /Invalid or unsafe URL/);
    assert.equal(requests.filter((r) => r.url.includes("api.firecrawl.dev")).length, 1, "unsafe URL never reached Firecrawl");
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

  it("CHAT search request: web_search offered + executed via Firecrawl, answer cites sources", async () => {
    const fx = await freshProject("search-chat");
    requests.length = 0;
    let providerCalls = 0;
    let firecrawlCalls = 0;
    scenario = (req) => {
      if (req.url.includes("api.firecrawl.dev/v2/search")) {
        firecrawlCalls += 1;
        return jsonRes(FIRECRAWL_SEARCH_FIXTURE);
      }
      providerCalls += 1;
      return providerCalls === 1
        ? providerToolCall(req, "web_search", { query: "OMRAJSINH RAVALJI" })
        : providerText(req, "According to the web results, Omrajsinh Ravalji is a developer from Vadodara. Source: https://example.org/omrajsinh-ravalji");
    };
    try {
      const { result, events } = await runChat(fx, "search about OMRAJSINH RAVALJI");
      const providerRequests = requests.filter((r) => r.url.includes("mock-"));
      assert.ok(requestHasTools(providerRequests[0]), "tools offered (search not trapped in conversational branch)");
      const firstFlat = JSON.stringify(providerRequests[0].body);
      assert.ok(firstFlat.includes("web_search"), "web_search tool definition offered");
      assert.ok(firstFlat.includes("web_scrape"), "web_scrape tool definition offered");
      assert.ok(firstFlat.includes("use web_search and answer from its results"), "search instruction present");
      assert.ok(firstFlat.includes("untrusted external data"), "untrusted-data framing present");
      assert.ok(firstFlat.includes("Cite only URLs that actually appear in web_search results"), "cite-only-present-URLs rule present");
      assert.ok(firstFlat.includes("never claim a search succeeded when it returned no results or failed"), "no false-success claim rule present");
      assert.ok(events.some((e) => e.type === "tool" && e.message.includes("web_search") && e.message.includes("ok")), "web_search executed successfully");
      assert.equal(firecrawlCalls, 1, "Firecrawl called exactly once");
      const fcReq = requests.find((r) => r.url.includes("api.firecrawl.dev"));
      assert.equal(fcReq?.headers?.Authorization, "Bearer fc-test-key", "server key sent to Firecrawl, never to the model/browser");
      assert.ok(!JSON.stringify(providerRequests[0].body).includes("fc-test-key"), "API key never appears in provider traffic");
      assert.ok(JSON.stringify(providerRequests[1].body).includes("example.org/omrajsinh-ravalji"), "search results fed back to the model");
      assert.match(result.message, /example\.org\/omrajsinh-ravalji/, "final answer cites the source URL");
      assert.ok(!result.message.includes("could not be verified"), "genuine result citations are not flagged");
      assert.ok(!/don't have access to .*search|no access to real-time search/i.test(result.message), "never claims search is unavailable when it ran");
      assert.equal(result.changedPaths.length, 0);
    } finally { await cleanup(fx.userId); }
  });

  it("named-entity question in CHAT uses Firecrawl web_search instead of memory (production hallucination regression)", async () => {
    const fx = await freshProject("entity-who");
    requests.length = 0;
    let providerCalls = 0;
    let firecrawlCalls = 0;
    scenario = (req) => {
      if (req.url.includes("api.firecrawl.dev/v2/search")) { firecrawlCalls += 1; return jsonRes(FIRECRAWL_SEARCH_FIXTURE); }
      providerCalls += 1;
      return providerCalls === 1
        ? providerToolCall(req, "web_search", { query: "OMRAJSINH RAVALJI" })
        : providerText(req, "Omrajsinh Ravalji is a developer from Vadodara, Gujarat. Source: https://example.org/omrajsinh-ravalji");
    };
    try {
      const { result, events } = await runChat(fx, "Who is OMRAJSINH RAVALJI?");
      const providerRequests = requests.filter((r) => r.url.includes("mock-"));
      assert.ok(requestHasTools(providerRequests[0]), "tools offered for a named-entity question (not trapped in conversational branch)");
      const firstFlat = JSON.stringify(providerRequests[0].body);
      assert.ok(firstFlat.includes("verify with web_search before answering instead of relying on memory"), "entity-verification instruction present");
      assert.ok(events.some((e) => e.type === "tool" && e.message.includes("web_search") && e.message.includes("ok")), "web_search executed");
      assert.equal(firecrawlCalls, 1, "Firecrawl called exactly once");
      assert.match(result.message, /Vadodara/, "answer comes from search results, not memory");
      assert.match(result.message, /example\.org\/omrajsinh-ravalji/, "answer cites the real result URL");
      assert.ok(!result.message.includes("could not be verified"), "genuine citation not flagged");
      assert.ok(!/politician|MLA|Bharatiya/i.test(result.message), "no hallucinated biography");
    } finally { await cleanup(fx.userId); }
  });

  it("web_scrape in CHAT: reads a result page, answer cites the scraped URL and passes verification", async () => {
    const fx = await freshProject("scrape-chat");
    requests.length = 0;
    let providerCalls = 0;
    let scrapeCalls = 0;
    scenario = (req) => {
      if (req.url.includes("api.firecrawl.dev/v2/scrape")) { scrapeCalls += 1; return jsonRes(FIRECRAWL_SCRAPE_FIXTURE); }
      providerCalls += 1;
      return providerCalls === 1
        ? providerToolCall(req, "web_scrape", { url: "https://example.org/omrajsinh-ravalji" })
        : providerText(req, "From the page: Omrajsinh Ravalji is a Vadodara-based developer building AI tools. https://example.org/omrajsinh-ravalji");
    };
    try {
      const { result, events } = await runChat(fx, "Read https://example.org/omrajsinh-ravalji and tell me who he is");
      assert.ok(events.some((e) => e.type === "tool" && e.message.includes("web_scrape") && e.message.includes("ok")), "web_scrape executed");
      assert.equal(scrapeCalls, 1, "Firecrawl scrape called exactly once");
      assert.match(result.message, /Vadodara-based developer/);
      assert.ok(!result.message.includes("could not be verified"), "scraped page URL counts as a verified source");
      assert.equal(result.changedPaths.length, 0);
    } finally { await cleanup(fx.userId); }
  });

  it("missing FIRECRAWL_API_KEY in CHAT: tool error says not configured, zero Firecrawl calls, honest answer", async () => {
    const fx = await freshProject("search-nokey");
    requests.length = 0;
    let providerCalls = 0;
    let firecrawlCalls = 0;
    scenario = (req) => {
      if (req.url.includes("api.firecrawl.dev")) { firecrawlCalls += 1; return jsonRes(FIRECRAWL_SEARCH_FIXTURE); }
      providerCalls += 1;
      return providerCalls === 1
        ? providerToolCall(req, "web_search", { query: "OMRAJSINH RAVALJI" })
        : providerText(req, "Web search is not configured on this server right now, so I cannot look that up. Please ask the site owner to configure it.");
    };
    const saved = process.env.FIRECRAWL_API_KEY;
    delete process.env.FIRECRAWL_API_KEY;
    try {
      const { result, events } = await runChat(fx, "search about OMRAJSINH RAVALJI");
      assert.ok(events.some((e) => e.type === "tool" && e.message.includes("web_search") && e.message.includes("error")), "web_search reported an error");
      assert.equal(firecrawlCalls, 0, "no network call without a key");
      const providerRequests = requests.filter((r) => r.url.includes("mock-"));
      assert.ok(JSON.stringify(providerRequests[1].body).includes("not configured on this server (FIRECRAWL_API_KEY is not set)"), "config error fed back to the model");
      assert.match(result.message, /not configured/i);
      assert.equal(result.changedPaths.length, 0);
    } finally {
      if (saved !== undefined) process.env.FIRECRAWL_API_KEY = saved;
      await cleanup(fx.userId);
    }
  });

  it("Firecrawl credits exhausted (402): honest tool error, no invented sources", async () => {
    const fx = await freshProject("search-credits");
    requests.length = 0;
    let providerCalls = 0;
    scenario = (req) => {
      if (req.url.includes("api.firecrawl.dev/v2/search")) return fcError(402, "Insufficient credits");
      providerCalls += 1;
      return providerCalls === 1
        ? providerToolCall(req, "web_search", { query: "OMRAJSINH RAVALJI" })
        : providerText(req, "I could not complete the search because the search service credits are exhausted. I do not have verified sources for this.");
    };
    try {
      const { result, events } = await runChat(fx, "search about OMRAJSINH RAVALJI");
      assert.ok(events.some((e) => e.type === "tool" && e.message.includes("web_search") && e.message.includes("error")), "web_search reported an error");
      const providerRequests = requests.filter((r) => r.url.includes("mock-"));
      assert.ok(JSON.stringify(providerRequests[1].body).includes("insufficient Firecrawl credits"), "credits error fed back to the model");
      assert.match(result.message, /credits are exhausted/i);
      assert.ok(!/https?:\/\//.test(result.message), "no invented source URLs");
      assert.equal(result.changedPaths.length, 0);
    } finally { await cleanup(fx.userId); }
  });
});
