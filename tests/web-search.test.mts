// Unified search orchestration tests (mocked fetch, NO paid calls).
// Five providers (Firecrawl, Tavily, Exa, SerpApi, Wikipedia) behind
// one orchestrator: intent-based selection, bounded sequential
// fallback, Wikipedia parallel supplement for encyclopedic queries,
// canonical-URL de-duplication, quota/cooldown tracking, and honest
// errors — never fabricated results. No Brave anywhere.
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";

process.env.DATABASE_URL ||= "postgresql://postgres:postgres@127.0.0.1:5433/postgres";
process.env.SESSION_SECRET ||= "unit-test-secret";
process.env.NEXLY_OPENAI_BASE_URL = "https://mock-openai.invalid/v1";
process.env.NEXLY_DEEPSEEK_BASE_URL = "https://mock-deepseek.invalid/v1";
process.env.NEXLY_ANTHROPIC_BASE_URL = "https://mock-anthropic.invalid";
process.env.NEXLY_GEMINI_BASE_URL = "https://mock-gemini.invalid";

const intent = await import("../src/lib/agent/intent.ts");
const webSearch = await import("../src/lib/agent/web-search.ts");
const providers = await import("../src/lib/agent/search-providers.ts");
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

// ---------- mocked fetch (provider + search endpoints) ----------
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

// ---------- fixtures (documented API shapes) ----------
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
const TAVILY_FIXTURE = {
  query: "topic",
  results: [
    { title: "Tavily Result One", url: "https://example.com/tavily-one", content: "Tavily content <b>one</b> about the topic.", score: 0.91 },
    { title: "Tavily Result Two", url: "https://example.com/tavily-two", content: "Second tavily content.", score: 0.72 },
  ],
  usage: { credits: 1 },
};
const EXA_FIXTURE = {
  results: [
    { title: "Exa One", url: "https://example.com/exa-one", highlights: ["Exa highlight snippet one."], text: "full text ignored when highlight exists" },
    { title: "Exa Two", url: "https://example.com/exa-two", highlights: [], summary: "Exa summary fallback.", text: "full text two" },
  ],
};
const SERPAPI_FIXTURE = {
  organic_results: [
    { position: 1, title: "Serp One", link: "https://example.com/serp-one", snippet: "Serp snippet one." },
    { position: 2, title: "Serp Two", link: "https://example.com/serp-two", snippet: "Serp snippet two." },
  ],
};
const WIKI_SEARCH_FIXTURE = {
  batchcomplete: "",
  query: {
    pages: [
      { pageid: 2, title: "Charles Babbage", index: 2, fullurl: "https://en.wikipedia.org/wiki/Charles_Babbage", extract: "Charles Babbage was an English polymath who originated the concept of a digital programmable computer." },
      { pageid: 1, title: "Ada Lovelace", index: 1, fullurl: "https://en.wikipedia.org/wiki/Ada_Lovelace", extract: "Augusta Ada King, Countess of Lovelace, was an English mathematician and writer, chiefly known for her work on Charles Babbage's Analytical Engine." },
    ],
  },
};
const WIKI_ARTICLE_FIXTURE = {
  query: {
    pages: [
      { pageid: 512, title: "Vadodara", fullurl: "https://en.wikipedia.org/wiki/Vadodara", extract: "Vadodara, formerly known as Baroda, is a city in the state of Gujarat in India.\n\nIt is the 18th largest city in India." },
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

const ENV_KEYS = ["OPENAI_API_KEY", "DEEPSEEK_API_KEY", "ANTHROPIC_API_KEY", "GEMINI_API_KEY", "FIRECRAWL_API_KEY", "TAVILY_API_KEY", "EXA_API_KEY", "SERPAPI_API_KEY"] as const;
const SEARCH_ENV: Record<string, string> = {
  FIRECRAWL_API_KEY: "fc-test-key",
  TAVILY_API_KEY: "tvly-test-key",
  EXA_API_KEY: "exa-test-key",
  SERPAPI_API_KEY: "serp-test-key",
};
before(async () => {
  if (!dbOk) return;
  for (const k of ENV_KEYS) process.env[k] = SEARCH_ENV[k] ?? `test-${k.toLowerCase()}-key`;
});
beforeEach(() => {
  webSearch.resetSearchProviderStats();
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
function routedFetch(handlers: Array<[string, (call: { url: string; init?: MockInit }) => Response | Promise<Response>]>) {
  const base = recordingFetch((call) => {
    for (const [needle, fn] of handlers) if (call.url.includes(needle)) return fn(call);
    throw new Error("unexpected url: " + call.url);
  });
  return { ...base, countTo: (s: string) => base.calls.filter((c) => c.url.includes(s)).length };
}
function fcError(status: number, error: string): Response {
  return jsonRes({ success: false, error }, status);
}
const hangUntilAbort = (call: { init?: MockInit }) => new Promise<Response>((_resolve, reject) => {
  call.init?.signal?.addEventListener("abort", () => reject(new Error("aborted by signal")), { once: true });
});
const dummyProject = {} as unknown as Parameters<typeof tools.executeAgentTool>[0];
const ALL_PROVIDER_KEYS = { firecrawlApiKey: "fc-x", tavilyApiKey: "tv-x", exaApiKey: "exa-x", serpapiApiKey: "serp-x" };

describe("provider request formation + parsing (mocked fetchFn)", () => {
  it("Firecrawl: POST /v2/search Bearer + documented body; sanitized/deduped parse with provider tag", async () => {
    const { calls, fetchFn } = recordingFetch(() => jsonRes(FIRECRAWL_SEARCH_FIXTURE));
    const results = await providers.searchFirecrawl("OMRAJSINH RAVALJI", { apiKey: "fc-unit-key", fetchFn });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://api.firecrawl.dev/v2/search");
    assert.equal(calls[0].init?.method, "POST");
    assert.equal(calls[0].init?.headers?.Authorization, "Bearer fc-unit-key");
    const body = JSON.parse(calls[0].init?.body || "{}") as Record<string, unknown>;
    assert.equal(body.query, "OMRAJSINH RAVALJI");
    assert.equal(body.limit, 5);
    assert.deepEqual(body.sources, [{ type: "web" }]);
    assert.equal(results.length, 3);
    assert.equal(results[0].provider, "firecrawl");
    assert.equal(results[0].title, "Omrajsinh Ravalji — Developer & Creator");
    assert.match(results[0].snippet, /Vadodara/);
    assert.ok(!results[0].snippet.includes("<b>"));
    assert.match(results[2].snippet, /readable content/);
  });

  it("Tavily: POST /search Bearer + basic depth; content→snippet, score preserved", async () => {
    const { calls, fetchFn } = recordingFetch(() => jsonRes(TAVILY_FIXTURE));
    const results = await providers.searchTavily("topic", { tavilyApiKey: "tvly-x", fetchFn });
    assert.equal(calls[0].url, "https://api.tavily.com/search");
    assert.equal(calls[0].init?.headers?.Authorization, "Bearer tvly-x");
    const body = JSON.parse(calls[0].init?.body || "{}") as Record<string, unknown>;
    assert.equal(body.query, "topic");
    assert.equal(body.max_results, 5);
    assert.equal(body.search_depth, "basic");
    assert.equal(results.length, 2);
    assert.equal(results[0].provider, "tavily");
    assert.equal(results[0].score, 0.91);
    assert.match(results[0].snippet, /Tavily content one/);
    assert.ok(!results[0].snippet.includes("<b>"));
  });

  it("Exa: POST /search x-api-key + highlights; snippet prefers highlights[0], then summary", async () => {
    const { calls, fetchFn } = recordingFetch(() => jsonRes(EXA_FIXTURE));
    const results = await providers.searchExa("semantic topic", { exaApiKey: "exa-x", fetchFn });
    assert.equal(calls[0].url, "https://api.exa.ai/search");
    assert.equal(calls[0].init?.headers?.Authorization, undefined);
    assert.equal(calls[0].init?.headers?.["x-api-key"], "exa-x");
    const body = JSON.parse(calls[0].init?.body || "{}") as Record<string, unknown>;
    assert.equal(body.query, "semantic topic");
    assert.equal(body.numResults, 5);
    assert.equal(body.type, "auto");
    assert.equal(results[0].provider, "exa");
    assert.equal(results[0].snippet, "Exa highlight snippet one.");
    assert.equal(results[1].snippet, "Exa summary fallback.");
  });

  it("SerpApi: GET /search.json engine=google with key in query; organic_results parsed", async () => {
    const { calls, fetchFn } = recordingFetch(() => jsonRes(SERPAPI_FIXTURE));
    const results = await providers.searchSerpApi("coffee", { serpapiApiKey: "serp-x", fetchFn });
    const url = new URL(calls[0].url);
    assert.equal(url.origin + url.pathname, "https://serpapi.com/search.json");
    assert.equal(url.searchParams.get("engine"), "google");
    assert.equal(url.searchParams.get("q"), "coffee");
    assert.equal(url.searchParams.get("api_key"), "serp-x");
    assert.equal(results.length, 2);
    assert.equal(results[0].provider, "serpapi");
    assert.equal(results[0].url, "https://example.com/serp-one");
    assert.equal(results[0].snippet, "Serp snippet one.");
  });

  it("Wikipedia: Action API generator=search with descriptive UA; fv2 pages sorted by index", async () => {
    const { calls, fetchFn } = recordingFetch(() => jsonRes(WIKI_SEARCH_FIXTURE));
    const results = await providers.searchWikipedia("Ada Lovelace", { fetchFn });
    const url = new URL(calls[0].url);
    assert.equal(url.origin + url.pathname, "https://en.wikipedia.org/w/api.php");
    assert.equal(url.searchParams.get("action"), "query");
    assert.equal(url.searchParams.get("generator"), "search");
    assert.equal(url.searchParams.get("gsrsearch"), "Ada Lovelace");
    assert.match(url.searchParams.get("prop") || "", /extracts/);
    assert.equal(url.searchParams.get("exintro"), "1");
    assert.match(calls[0].init?.headers?.["User-Agent"] || "", /^NEXLY-WebSearch\/1\.0 \(https:\/\/nexlyai\.vercel\.app\)$/);
    assert.equal(results.length, 2);
    assert.equal(results[0].title, "Ada Lovelace");
    assert.equal(results[0].provider, "wikipedia");
    assert.equal(results[0].url, "https://en.wikipedia.org/wiki/Ada_Lovelace");
    assert.match(results[0].snippet, /mathematician/);
    assert.equal(results[1].title, "Charles Babbage");
  });

  it("Wikipedia parser tolerates formatversion=1 object-shaped pages", () => {
    const results = providers.parseWikipediaSearchJson({
      query: { pages: { "12": { title: "Vadodara", fullurl: "https://en.wikipedia.org/wiki/Vadodara", extract: "Vadodara is a city in Gujarat." } } },
    });
    assert.equal(results.length, 1);
    assert.equal(results[0].title, "Vadodara");
  });

  it("Wikipedia article retrieval + title-from-URL extraction", async () => {
    const { calls, fetchFn } = recordingFetch(() => jsonRes(WIKI_ARTICLE_FIXTURE));
    const article = await providers.fetchWikipediaArticle("Vadodara", { fetchFn });
    assert.equal(article.title, "Vadodara");
    assert.equal(article.url, "https://en.wikipedia.org/wiki/Vadodara");
    assert.match(article.extract, /Gujarat/);
    assert.match(decodeURIComponent(new URL(calls[0].url).searchParams.get("titles") || ""), /Vadodara/);
    assert.equal(providers.wikipediaTitleFromUrl("https://en.wikipedia.org/wiki/Vadodara"), "Vadodara");
    assert.equal(providers.wikipediaTitleFromUrl("https://en.wikipedia.org/wiki/Ada_Lovelace"), "Ada Lovelace");
    assert.equal(providers.wikipediaTitleFromUrl("https://example.org/wiki/Vadodara"), null);
    assert.equal(providers.wikipediaTitleFromUrl("not a url"), null);
  });
});

describe("provider error taxonomy (mocked fetchFn)", () => {
  it("classifies HTTP failures by kind per provider", async () => {
    const kindOf = async (p: Promise<unknown>) => {
      try { await p; return "no-throw"; } catch (e) {
        assert.ok(e instanceof providers.ProviderSearchError, String(e));
        return (e as InstanceType<typeof providers.ProviderSearchError>).kind;
      }
    };
    assert.equal(await kindOf(providers.searchTavily("q", { tavilyApiKey: "x", fetchFn: recordingFetch(() => jsonRes({ detail: { error: "Unauthorized: missing or invalid API key" } }, 401)).fetchFn })), "auth");
    assert.equal(await kindOf(providers.searchExa("q", { exaApiKey: "x", fetchFn: recordingFetch(() => jsonRes({ error: "Insufficient credits" }, 402)).fetchFn })), "quota");
    assert.equal(await kindOf(providers.searchSerpApi("q", { serpapiApiKey: "x", fetchFn: recordingFetch(() => jsonRes({ error: "too fast" }, 429)).fetchFn })), "rate_limited");
    assert.equal(await kindOf(providers.searchFirecrawl("q", { apiKey: "x", fetchFn: recordingFetch(() => fcError(500, "boom")).fetchFn })), "unavailable");
    assert.equal(await kindOf(providers.searchTavily("q", { tavilyApiKey: "x", fetchFn: recordingFetch(() => new Response("<html>nope</html>", { status: 200 })).fetchFn })), "unreadable");
  });

  it("SerpApi payload-level errors (HTTP 200 + error field) classify auth vs quota by message", async () => {
    const auth = recordingFetch(() => jsonRes({ error: "Invalid API key. Please check your key." }));
    await assert.rejects(providers.searchSerpApi("q", { serpapiApiKey: "x", fetchFn: auth.fetchFn }), (e: unknown) => {
      assert.ok(e instanceof providers.ProviderSearchError);
      assert.equal((e as InstanceType<typeof providers.ProviderSearchError>).kind, "auth");
      return true;
    });
    const quota = recordingFetch(() => jsonRes({ error: "You have exhausted your monthly quota of 250 searches." }));
    await assert.rejects(providers.searchSerpApi("q", { serpapiApiKey: "x", fetchFn: quota.fetchFn }), (e: unknown) => {
      assert.ok(e instanceof providers.ProviderSearchError);
      assert.equal((e as InstanceType<typeof providers.ProviderSearchError>).kind, "quota");
      return true;
    });
  });

  it("missing provider key → not_configured with zero network calls; timeouts classify as timeout", async () => {
    const missing = recordingFetch(() => jsonRes(TAVILY_FIXTURE));
    await assert.rejects(providers.searchTavily("q", { fetchFn: missing.fetchFn }), (e: unknown) => {
      assert.ok(e instanceof providers.ProviderSearchError);
      assert.equal((e as InstanceType<typeof providers.ProviderSearchError>).kind, "not_configured");
      assert.match((e as Error).message, /TAVILY_API_KEY/);
      return true;
    });
    assert.equal(missing.calls.length, 0);

    const slow = recordingFetch(hangUntilAbort);
    await assert.rejects(providers.searchTavily("q", { tavilyApiKey: "x", fetchFn: slow.fetchFn, timeoutMs: 40 }), (e: unknown) => {
      assert.ok(e instanceof providers.ProviderSearchError);
      assert.equal((e as InstanceType<typeof providers.ProviderSearchError>).kind, "timeout");
      return true;
    });
  });
});

describe("usage tracking + cooldowns", () => {
  it("records attempts/success/failure and cools down after rate-limit and quota failures", () => {
    providers.recordProviderAttempt("tavily");
    providers.recordProviderAttempt("tavily");
    providers.recordProviderSuccess("tavily");
    let stats = webSearch.getSearchProviderStats();
    assert.equal(stats.tavily.requests, 2);
    assert.equal(stats.tavily.monthlyRequests, 2);
    assert.ok(stats.tavily.lastSuccessAt !== null && stats.tavily.lastSuccessAt > 0);
    assert.equal(stats.tavily.coolingDown, false);
    providers.recordProviderFailure("tavily", "rate_limited");
    stats = webSearch.getSearchProviderStats();
    assert.equal(stats.tavily.rateLimited, 1);
    assert.equal(stats.tavily.lastErrorKind, "rate_limited");
    assert.equal(stats.tavily.coolingDown, true);
    providers.recordProviderFailure("exa", "quota");
    assert.equal(webSearch.getSearchProviderStats().exa.coolingDown, true);
    assert.equal(webSearch.getSearchProviderStats().exa.quotaHits, 1);
    providers.recordProviderFailure("serpapi", "auth");
    assert.equal(webSearch.getSearchProviderStats().serpapi.authDisabled, true);
    assert.match(webSearch.getSearchProviderStats().firecrawl.freeAllowance, /1,000 credits/);
    assert.match(webSearch.getSearchProviderStats().serpapi.freeAllowance, /250 searches/);
  });
});

describe("searchWeb orchestration (mocked fetchFn)", () => {
  it("general query: only the primary provider is called (no wiki for news/current, no extra providers)", async () => {
    const r = routedFetch([
      ["api.firecrawl.dev", () => jsonRes(FIRECRAWL_SEARCH_FIXTURE)],
      ["en.wikipedia.org", () => jsonRes(WIKI_SEARCH_FIXTURE)],
    ]);
    const outcome = await webSearch.searchWeb("latest news about the jazz festival", { ...ALL_PROVIDER_KEYS, fetchFn: r.fetchFn });
    assert.equal(outcome.source, "firecrawl");
    assert.equal(r.countTo("api.firecrawl.dev"), 1);
    assert.equal(r.countTo("api.tavily.com"), 0);
    assert.equal(r.countTo("api.exa.ai"), 0);
    assert.equal(r.countTo("serpapi.com"), 0);
    assert.equal(r.countTo("en.wikipedia.org"), 0, "Wikipedia skipped for current-news queries");
  });

  it("research intent prefers Exa; planProviderOrder is deterministic", async () => {
    assert.equal(webSearch.planProviderOrder("latest news today")[0], "firecrawl");
    assert.equal(webSearch.planProviderOrder("deep dive research comparing database engines")[0], "exa");
    const r = routedFetch([
      ["api.exa.ai", () => jsonRes(EXA_FIXTURE)],
      ["api.firecrawl.dev", () => jsonRes(FIRECRAWL_SEARCH_FIXTURE)],
    ]);
    const outcome = await webSearch.searchWeb("deep dive research comparing vector databases", { ...ALL_PROVIDER_KEYS, fetchFn: r.fetchFn });
    assert.equal(outcome.source, "exa");
    assert.equal(r.countTo("api.exa.ai"), 1);
    assert.equal(r.countTo("api.firecrawl.dev"), 0);
    assert.equal(r.countTo("api.tavily.com"), 0);
  });

  it("fallback: Firecrawl quota (402) → Tavily succeeds; each called once", async () => {
    const r = routedFetch([
      ["api.firecrawl.dev", () => fcError(402, "Insufficient credits")],
      ["api.tavily.com", () => jsonRes(TAVILY_FIXTURE)],
    ]);
    const outcome = await webSearch.searchWeb("latest news about the jazz festival", { ...ALL_PROVIDER_KEYS, fetchFn: r.fetchFn });
    assert.equal(outcome.source, "tavily");
    assert.equal(outcome.results[0].provider, "tavily");
    assert.equal(r.countTo("api.firecrawl.dev"), 1);
    assert.equal(r.countTo("api.tavily.com"), 1);
    assert.equal(r.countTo("serpapi.com"), 0);
    assert.equal(r.countTo("api.exa.ai"), 0);
  });

  it("fallback chain: Firecrawl 500 → Tavily 429 → SerpApi 401 → Exa succeeds", async () => {
    const r = routedFetch([
      ["api.firecrawl.dev", () => fcError(500, "boom")],
      ["api.tavily.com", () => jsonRes({ detail: { error: "rate limited" } }, 429)],
      ["serpapi.com", () => jsonRes({ error: "Invalid API key" }, 401)],
      ["api.exa.ai", () => jsonRes(EXA_FIXTURE)],
    ]);
    const outcome = await webSearch.searchWeb("latest news about electric vehicles", { ...ALL_PROVIDER_KEYS, fetchFn: r.fetchFn });
    assert.equal(outcome.source, "exa");
    assert.equal(r.countTo("api.firecrawl.dev"), 1);
    assert.equal(r.countTo("api.tavily.com"), 1);
    assert.equal(r.countTo("serpapi.com"), 1);
    assert.equal(r.countTo("api.exa.ai"), 1);
  });

  it("entity query: Wikipedia supplements in parallel, duplicates removed, source=multi", async () => {
    const fcFixture = {
      success: true,
      data: {
        web: [
          { title: "Ada Lovelace (Wikipedia)", description: "From Firecrawl result.", url: "https://en.wikipedia.org/wiki/Ada_Lovelace" },
          { title: "Ada biography", description: "A biography page.", url: "https://example.org/ada" },
        ],
      },
    };
    const r = routedFetch([
      ["api.firecrawl.dev", () => jsonRes(fcFixture)],
      ["en.wikipedia.org", () => jsonRes(WIKI_SEARCH_FIXTURE)],
    ]);
    const outcome = await webSearch.searchWeb("Who is Ada Lovelace?", { firecrawlApiKey: "fc-x", fetchFn: r.fetchFn });
    assert.equal(outcome.source, "multi");
    assert.equal(r.countTo("api.firecrawl.dev"), 1);
    assert.equal(r.countTo("en.wikipedia.org"), 1);
    assert.equal(outcome.results.length, 3, "primary 2 + wiki-unique 1 (Ada deduped)");
    assert.equal(outcome.results[0].provider, "firecrawl");
    assert.equal(outcome.results[2].provider, "wikipedia");
    assert.equal(outcome.results[2].title, "Charles Babbage");
    assert.equal(new Set(outcome.results.map((x) => x.url)).size, 3, "no duplicate URLs");
  });

  it("no keys configured → Wikipedia-only success for encyclopedic queries", async () => {
    const r = routedFetch([["en.wikipedia.org", () => jsonRes(WIKI_SEARCH_FIXTURE)]]);
    const outcome = await webSearch.searchWeb("Ada Lovelace biography", { fetchFn: r.fetchFn });
    assert.equal(outcome.source, "wikipedia");
    assert.equal(outcome.results[0].provider, "wikipedia");
    assert.equal(r.countTo("api.firecrawl.dev"), 0);
  });

  it("nothing configured + Wikipedia-inapplicable → WebSearchConfigError, zero calls", async () => {
    const r = routedFetch([["en.wikipedia.org", () => jsonRes(WIKI_SEARCH_FIXTURE)]]);
    await assert.rejects(webSearch.searchWeb("latest news today price of gold", { fetchFn: r.fetchFn }), (e: unknown) => {
      assert.ok(e instanceof webSearch.WebSearchConfigError);
      assert.match((e as Error).message, /no search provider API keys are set/);
      return true;
    });
    assert.equal(r.calls.length, 0);
  });

  it("all providers fail → honest unavailable error naming each failure, no fabricated results", async () => {
    const r = routedFetch([
      ["api.firecrawl.dev", () => fcError(500, "boom")],
      ["api.tavily.com", () => jsonRes({ detail: { error: "boom" } }, 500)],
    ]);
    await assert.rejects(
      webSearch.searchWeb("latest news about jazz", { firecrawlApiKey: "fc-x", tavilyApiKey: "tv-x", fetchFn: r.fetchFn }),
      /Web search unavailable right now \(Firecrawl .*; Tavily .*\)/,
    );
  });

  it("providers responding empty → source none (not an error), chain tries next provider", async () => {
    const r = routedFetch([
      ["api.firecrawl.dev", () => jsonRes({ success: true, data: { web: [] } })],
      ["api.tavily.com", () => jsonRes({ results: [] })],
    ]);
    const outcome = await webSearch.searchWeb("latest news about obscure local event", { firecrawlApiKey: "fc-x", tavilyApiKey: "tv-x", fetchFn: r.fetchFn });
    assert.equal(outcome.source, "none");
    assert.deepEqual(outcome.results, []);
    assert.equal(r.countTo("api.firecrawl.dev"), 1);
    assert.equal(r.countTo("api.tavily.com"), 1);
  });

  it("quota exhaustion cools the provider down: next search skips it without a network call", async () => {
    const r = routedFetch([["api.firecrawl.dev", () => fcError(402, "Insufficient credits")]]);
    const opts = { firecrawlApiKey: "fc-x", fetchFn: r.fetchFn };
    await assert.rejects(webSearch.searchWeb("latest news about jazz", opts), /insufficient credits/);
    assert.equal(r.countTo("api.firecrawl.dev"), 1);
    assert.equal(webSearch.getSearchProviderStats().firecrawl.coolingDown, true);
    assert.equal(webSearch.getSearchProviderStats().firecrawl.quotaHits, 1);
    await assert.rejects(webSearch.searchWeb("latest news about jazz", opts), /skipped \(cooling down after quota\)/);
    assert.equal(r.countTo("api.firecrawl.dev"), 1, "no second network call while cooling down");
  });

  it("pre-aborted signal → aborted error with zero calls; secret queries refused with zero calls", async () => {
    const r = routedFetch([["api.firecrawl.dev", () => jsonRes(FIRECRAWL_SEARCH_FIXTURE)]]);
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(webSearch.searchWeb("anything", { firecrawlApiKey: "fc-x", fetchFn: r.fetchFn, signal: controller.signal }), /aborted/i);
    await assert.rejects(webSearch.searchWeb("api_key=sk-abcdefgh123456", { firecrawlApiKey: "fc-x", fetchFn: r.fetchFn }), /Refused/);
    assert.equal(r.calls.length, 0);
  });

  it("canonicalUrlKey normalizes case, fragments, tracking params, trailing slash", () => {
    assert.equal(
      webSearch.canonicalUrlKey("https://EXAMPLE.org/Page/?utm_source=x&gclid=1#frag"),
      webSearch.canonicalUrlKey("https://example.org/Page"),
    );
  });
});

describe("scrapeWebpage (Firecrawl primary, Wikipedia via MediaWiki API)", () => {
  it("Firecrawl scrape: POST /v2/scrape markdown + onlyMainContent; parses metadata", async () => {
    const { calls, fetchFn } = recordingFetch(() => jsonRes(FIRECRAWL_SCRAPE_FIXTURE));
    const outcome = await webSearch.scrapeWebpage("https://example.org/omrajsinh-ravalji", { apiKey: "fc-x", fetchFn });
    assert.equal(calls[0].url, "https://api.firecrawl.dev/v2/scrape");
    const body = JSON.parse(calls[0].init?.body || "{}") as Record<string, unknown>;
    assert.deepEqual(body.formats, ["markdown"]);
    assert.equal(body.onlyMainContent, true);
    assert.equal(outcome.provider, "firecrawl");
    assert.equal(outcome.title, "Omrajsinh Ravalji");
    assert.match(outcome.markdown, /Vadodara-based developer/);
    assert.equal(outcome.statusCode, 200);
  });

  it("Wikipedia URL → MediaWiki API content with CC BY-SA attribution; Firecrawl not called", async () => {
    const r = routedFetch([
      ["en.wikipedia.org", () => jsonRes(WIKI_ARTICLE_FIXTURE)],
      ["api.firecrawl.dev", () => { throw new Error("Firecrawl must not be called for Wikipedia URLs"); }],
    ]);
    const outcome = await webSearch.scrapeWebpage("https://en.wikipedia.org/wiki/Vadodara", { apiKey: "fc-x", fetchFn: r.fetchFn });
    assert.equal(outcome.provider, "wikipedia");
    assert.match(outcome.attribution || "", /CC BY-SA/);
    assert.equal(outcome.title, "Vadodara");
    assert.match(outcome.markdown, /Gujarat/);
    assert.equal(r.countTo("api.firecrawl.dev"), 0);
    // Works even with no Firecrawl key at all:
    const noKey = await webSearch.scrapeWebpage("https://en.wikipedia.org/wiki/Vadodara", { fetchFn: r.fetchFn });
    assert.equal(noKey.provider, "wikipedia");
  });

  it("Wikipedia API failure falls back to Firecrawl scrape", async () => {
    const r = routedFetch([
      ["en.wikipedia.org", () => jsonRes({ error: { code: "internal_api_error", info: "boom" } }, 500)],
      ["api.firecrawl.dev", () => jsonRes(FIRECRAWL_SCRAPE_FIXTURE)],
    ]);
    const outcome = await webSearch.scrapeWebpage("https://en.wikipedia.org/wiki/Vadodara", { apiKey: "fc-x", fetchFn: r.fetchFn });
    assert.equal(outcome.provider, "firecrawl");
    assert.equal(r.countTo("api.firecrawl.dev"), 1);
  });

  it("rejects unsafe scrape targets with ZERO network calls; missing Firecrawl key → config error", async () => {
    const unsafe = [
      "http://127.0.0.1/admin", "http://10.0.0.5/", "http://[::1]/",
      "http://169.254.169.254/latest/meta-data/", "http://2130706433/",
      "https://user:pass@example.org/", "ftp://example.org/file",
      "javascript:alert(1)", "http://localhost:3000/", "https://printer.local/",
      "https://service.internal/", "not a url",
    ];
    for (const url of unsafe) {
      const { calls, fetchFn } = recordingFetch(() => jsonRes(FIRECRAWL_SCRAPE_FIXTURE));
      await assert.rejects(webSearch.scrapeWebpage(url, { apiKey: "fc-x", fetchFn }), /Invalid or unsafe URL/);
      assert.equal(calls.length, 0, `no network call for ${url}`);
    }
    const missing = recordingFetch(() => jsonRes(FIRECRAWL_SCRAPE_FIXTURE));
    await assert.rejects(webSearch.scrapeWebpage("https://example.org/x", { fetchFn: missing.fetchFn }), webSearch.WebSearchConfigError);
    assert.equal(missing.calls.length, 0);
  });

  it("Firecrawl 402 on scrape → insufficient credits error", async () => {
    const { fetchFn } = recordingFetch(() => fcError(402, "Insufficient credits"));
    await assert.rejects(webSearch.scrapeWebpage("https://example.org/x", { apiKey: "fc-x", fetchFn }), /insufficient credits/i);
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
  it("isWebSearchRequest detects search + named-entity + URL requests only", () => {
    assert.equal(intent.isWebSearchRequest("search about OMRAJSINH RAVALJI"), true);
    // Founder identity questions use verified platform facts, not search
    // (Phase 10) — but a non-founder named entity still routes to search.
    assert.equal(intent.isWebSearchRequest("Who is OMRAJSINH RAVALJI?"), false);
    assert.equal(intent.isWebSearchRequest("who is omrajsinh ravalji?"), false);
    assert.equal(intent.isWebSearchRequest("Who is Ada Lovelace?"), true);
    assert.equal(intent.isWebSearchRequest("What is the capital of France?"), true);
    assert.equal(intent.isWebSearchRequest("read https://example.org/page and tell me about it"), true);
    assert.equal(intent.isWebSearchRequest("today there is a special day"), false);
    assert.equal(intent.isWebSearchRequest("tell me how can i eat apple"), false);
    assert.equal(intent.isWebSearchRequest("Who are you?"), false);
  });

  it("entity and URL prompts are NOT conversational; capability small-talk still is", () => {
    assert.equal(intent.classifyConversationalIntent("Who is OMRAJSINH RAVALJI?"), null);
    assert.equal(intent.classifyConversationalIntent("What is the capital of France?"), null);
    assert.equal(intent.classifyConversationalIntent("Who are you?")?.category, "capability");
    assert.equal(intent.classifyConversationalIntent("Read https://example.org/page and tell me about it"), null);
  });
});

describe("agent tools (web_search / web_scrape, mocked global fetch)", () => {
  it("web_search executes with env keys (primary provider), results carry provider tags", async () => {
    requests.length = 0;
    scenario = (req) => {
      if (req.url.includes("en.wikipedia.org")) return jsonRes({ query: { pages: [] } });
      if (req.url.includes("api.firecrawl.dev/v2/search")) return jsonRes(FIRECRAWL_SEARCH_FIXTURE);
      return new Response("unexpected url: " + req.url, { status: 500 });
    };
    const result = await tools.executeAgentTool(dummyProject, "web_search", { query: "OMRAJSINH RAVALJI" });
    assert.equal(result.ok, true);
    assert.ok(result.output.includes('"source":"firecrawl"'), result.output.slice(0, 200));
    assert.ok(result.output.includes('"provider":"firecrawl"'));
    const fc = requests.filter((r) => r.url.includes("api.firecrawl.dev"));
    assert.equal(fc.length, 1);
    assert.equal(fc[0].headers?.Authorization, "Bearer fc-test-key");
    assert.equal(requests.filter((r) => r.url.includes("api.tavily.com") || r.url.includes("api.exa.ai") || r.url.includes("serpapi.com")).length, 0, "only primary + free wiki supplement called");
  });

  it("web_search refuses secret-like queries at the tool layer (zero calls)", async () => {
    requests.length = 0;
    scenario = () => { throw new Error("network must not be called"); };
    const result = await tools.executeAgentTool(dummyProject, "web_search", { query: "api_key=sk-abcdefgh123456" });
    assert.equal(result.ok, false);
    assert.match(result.output, /refused/i);
    assert.equal(requests.length, 0);
  });

  it("no provider keys at all + news query → clear not-configured tool error (zero calls)", async () => {
    requests.length = 0;
    scenario = () => { throw new Error("network must not be called"); };
    const saved = Object.fromEntries(["FIRECRAWL_API_KEY", "TAVILY_API_KEY", "EXA_API_KEY", "SERPAPI_API_KEY"].map((k) => [k, process.env[k]]));
    for (const k of Object.keys(saved)) delete process.env[k];
    try {
      const result = await tools.executeAgentTool(dummyProject, "web_search", { query: "latest news about the jazz festival" });
      assert.equal(result.ok, false);
      assert.match(result.output, /not configured on this server \(no search provider API keys are set\)/);
      assert.equal(requests.length, 0);
    } finally {
      for (const [k, v] of Object.entries(saved)) if (v !== undefined) process.env[k] = v;
    }
  });

  it("web_scrape on a Wikipedia URL returns attributed content without any API key", async () => {
    requests.length = 0;
    scenario = (req) => req.url.includes("en.wikipedia.org")
      ? jsonRes(WIKI_ARTICLE_FIXTURE)
      : new Response("unexpected url: " + req.url, { status: 500 });
    const saved = process.env.FIRECRAWL_API_KEY;
    delete process.env.FIRECRAWL_API_KEY;
    try {
      const result = await tools.executeAgentTool(dummyProject, "web_scrape", { url: "https://en.wikipedia.org/wiki/Vadodara" });
      assert.equal(result.ok, true);
      assert.ok(result.output.includes('"provider":"wikipedia"'));
      assert.ok(result.output.includes("CC BY-SA"));
      assert.ok(result.output.includes("Gujarat"));
    } finally {
      if (saved !== undefined) process.env.FIRECRAWL_API_KEY = saved;
    }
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
  const wikiEmpty = (req: CapturedRequest) => req.url.includes("en.wikipedia.org");

  it("CHAT search request: web_search offered + executed via primary provider, answer cites sources", async () => {
    const fx = await freshProject("search-chat");
    requests.length = 0;
    let providerCalls = 0;
    let firecrawlCalls = 0;
    let wikiCalls = 0;
    scenario = (req) => {
      if (wikiEmpty(req)) { wikiCalls += 1; return jsonRes({ query: { pages: [] } }); }
      if (req.url.includes("api.firecrawl.dev/v2/search")) { firecrawlCalls += 1; return jsonRes(FIRECRAWL_SEARCH_FIXTURE); }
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
      assert.ok(firstFlat.includes("untrusted external data"), "untrusted-data framing present");
      assert.ok(firstFlat.includes("Cite only URLs that actually appear in web_search results"), "cite-only-present-URLs rule present");
      assert.ok(events.some((e) => e.type === "tool" && e.message.includes("web_search") && e.message.includes("ok")), "web_search executed successfully");
      assert.equal(firecrawlCalls, 1, "primary provider called exactly once");
      assert.equal(wikiCalls, 1, "free Wikipedia supplement called once for this encyclopedic query");
      assert.equal(requests.filter((r) => r.url.includes("api.tavily.com") || r.url.includes("api.exa.ai") || r.url.includes("serpapi.com")).length, 0, "no unnecessary paid-provider calls");
      const fcReq = requests.find((r) => r.url.includes("api.firecrawl.dev"));
      assert.equal(fcReq?.headers?.Authorization, "Bearer fc-test-key", "server key sent to provider, never to the model/browser");
      assert.ok(!JSON.stringify(providerRequests[0].body).includes("fc-test-key"), "API key never appears in provider traffic");
      assert.ok(JSON.stringify(providerRequests[1].body).includes("example.org/omrajsinh-ravalji"), "search results fed back to the model");
      assert.match(result.message, /example\.org\/omrajsinh-ravalji/, "final answer cites the source URL");
      assert.ok(!result.message.includes("could not be verified"), "genuine result citations are not flagged");
      assert.ok(!/don't have access to .*search|no access to real-time search/i.test(result.message), "never claims search is unavailable when it ran");
      assert.equal(result.changedPaths.length, 0);
    } finally { await cleanup(fx.userId); }
  });

  it("named-entity question in CHAT uses web_search instead of memory (production hallucination regression)", async () => {
    const fx = await freshProject("entity-who");
    requests.length = 0;
    let providerCalls = 0;
    let firecrawlCalls = 0;
    scenario = (req) => {
      if (wikiEmpty(req)) return jsonRes({ query: { pages: [] } });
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
      assert.equal(firecrawlCalls, 1, "primary provider called exactly once");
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

  it("no provider keys in CHAT: not-configured error, zero provider calls, honest answer", async () => {
    const fx = await freshProject("search-nokey");
    requests.length = 0;
    let providerCalls = 0;
    let providerApiCalls = 0;
    scenario = (req) => {
      if (req.url.includes("api.firecrawl.dev") || req.url.includes("api.tavily.com") || req.url.includes("api.exa.ai") || req.url.includes("serpapi.com") || req.url.includes("en.wikipedia.org")) {
        providerApiCalls += 1;
        return jsonRes({ error: "must not be called" }, 500);
      }
      providerCalls += 1;
      return providerCalls === 1
        ? providerToolCall(req, "web_search", { query: "latest news about OMRAJSINH RAVALJI" })
        : providerText(req, "Web search is not configured on this server right now, so I cannot look that up. Please ask the site owner to configure it.");
    };
    const saved = Object.fromEntries(["FIRECRAWL_API_KEY", "TAVILY_API_KEY", "EXA_API_KEY", "SERPAPI_API_KEY"].map((k) => [k, process.env[k]]));
    for (const k of Object.keys(saved)) delete process.env[k];
    try {
      const { result, events } = await runChat(fx, "search the latest news about OMRAJSINH RAVALJI");
      assert.ok(events.some((e) => e.type === "tool" && e.message.includes("web_search") && e.message.includes("error")), "web_search reported an error");
      assert.equal(providerApiCalls, 0, "no network call without any configured provider (news query also skips Wikipedia)");
      const providerRequests = requests.filter((r) => r.url.includes("mock-"));
      assert.ok(JSON.stringify(providerRequests[1].body).includes("not configured on this server (no search provider API keys are set)"), "config error fed back to the model");
      assert.match(result.message, /not configured/i);
      assert.equal(result.changedPaths.length, 0);
    } finally {
      for (const [k, v] of Object.entries(saved)) if (v !== undefined) process.env[k] = v;
      await cleanup(fx.userId);
    }
  });

  it("primary provider credits exhausted (402) with no other keys configured: honest error, no invented sources", async () => {
    const fx = await freshProject("search-credits");
    requests.length = 0;
    let providerCalls = 0;
    scenario = (req) => {
      if (wikiEmpty(req)) return jsonRes({ query: { pages: [] } });
      if (req.url.includes("api.firecrawl.dev/v2/search")) return fcError(402, "Insufficient credits");
      providerCalls += 1;
      return providerCalls === 1
        ? providerToolCall(req, "web_search", { query: "OMRAJSINH RAVALJI" })
        : providerText(req, "I could not complete the search because the search service credits are exhausted. I do not have verified sources for this.");
    };
    const saved = Object.fromEntries(["TAVILY_API_KEY", "EXA_API_KEY", "SERPAPI_API_KEY"].map((k) => [k, process.env[k]]));
    for (const k of Object.keys(saved)) delete process.env[k];
    try {
      const { result, events } = await runChat(fx, "search about OMRAJSINH RAVALJI");
      assert.ok(events.some((e) => e.type === "tool" && e.message.includes("web_search") && e.message.includes("error")), "web_search reported an error");
      const providerRequests = requests.filter((r) => r.url.includes("mock-"));
      assert.ok(JSON.stringify(providerRequests[1].body).includes("insufficient credits"), "credits error fed back to the model");
      assert.match(result.message, /credits are exhausted/i);
      assert.ok(!/https?:\/\//.test(result.message), "no invented source URLs");
      assert.equal(result.changedPaths.length, 0);
    } finally {
      for (const [k, v] of Object.entries(saved)) if (v !== undefined) process.env[k] = v;
      await cleanup(fx.userId);
    }
  });
});
