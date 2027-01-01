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

// Bing fixture: first result hides the real URL in a /ck/a redirect
// (base64 in the u param, as Bing emits), second is direct, third is junk.
const BING_REAL_URL = "https://example.com/real-page";
const BING_FIXTURE = `<li class="b_algo"><h2><a href="https://www.bing.com/ck/a?u=a1${Buffer.from(BING_REAL_URL).toString("base64")}&amp;p=abc123">Bing Title</a></h2><div class="b_caption"><p>Bing snippet here</p></div></li>
<li class="b_algo"><h2><a href="https://example.org/direct">Direct Title</a></h2><div class="b_caption"><p>Direct snippet</p></div></li>
<li class="b_algo"><h2><a href="javascript:alert(1)">Evil Title</a></h2><p>bad snippet</p></li>`;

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

  it("rejects javascript:, malformed, spaced, and redirect-to-javascript URLs; keeps only valid http(s)", () => {
    const malformed = `<html><body><table>
<tr><td><a href="javascript:alert(1)" class='result-link'>Evil JS</a></td></tr>
<tr><td class='result-snippet'>bad one</td></tr>
<tr><td><a href="//duckduckgo.com/l/?uddg=javascript%3Aalert%281%29" class='result-link'>Evil redirect</a></td></tr>
<tr><td class='result-snippet'>bad two</td></tr>
<tr><td><a href="http://exa mple.com/space" class='result-link'>Spaced URL</a></td></tr>
<tr><td class='result-snippet'>bad three</td></tr>
<tr><td><a href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fgood.example%2Fpage" class='result-link'>Good result</a></td></tr>
<tr><td class='result-snippet'>good snippet</td></tr>
</table></body></html>`;
    const results = webSearch.parseDuckDuckGoLiteHtml(malformed);
    assert.equal(results.length, 1);
    assert.equal(results[0].url, "https://good.example/page");
    assert.equal(webSearch.decodeDuckDuckGoUrl("javascript:alert(1)"), null);
    assert.equal(webSearch.decodeDuckDuckGoUrl("data:text/html;base64,xx"), null);
    assert.equal(webSearch.decodeDuckDuckGoUrl("//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fx"), "https://example.com/x");
  });

  it("sanitizes script/style blocks, entity-encoded tags, and control chars; survives out-of-range entities", () => {
    assert.equal(webSearch.stripHtml("<script>alert(1)</script><style>.x{}</style>Hello <b>World</b> &lt;tag&gt;"), "Hello World");
    assert.equal(webSearch.decodeHtmlEntities("&#999999999;"), "&#999999999;");
    assert.equal(webSearch.decodeHtmlEntities("&#65;&#x42;"), "AB");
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

  it("caps oversized queries at 500 chars before they reach the network", async () => {
    const urls: string[] = [];
    await webSearch.searchWeb("x".repeat(2000), {
      fetchFn: async (url) => { urls.push(url); return new Response(LITE_FIXTURE, { status: 200 }); },
    });
    assert.equal(new URL(urls[0]).searchParams.get("q")?.length, 500);
  });

  it("rejects oversized responses honestly instead of reading them unbounded", async () => {
    await assert.rejects(
      webSearch.searchWeb("big payload", {
        maxBytes: 64,
        fetchFn: async () => new Response(LITE_FIXTURE, { status: 200 }),
      }),
      /size limit/,
    );
  });

  it("timeout spans the body read: a slow-trickle Lite body times out, then fails honestly", async () => {
    const slowResponse = {
      ok: true,
      status: 200,
      headers: { get: () => null },
      body: {
        getReader: () => {
          let sent = false;
          return {
            read: async () => {
              await new Promise((r) => setTimeout(r, 150));
              if (sent) return { done: true, value: undefined };
              sent = true;
              return { done: false, value: new TextEncoder().encode("x") };
            },
            cancel: async () => undefined,
          };
        },
      },
    } as unknown as Response;
    await assert.rejects(
      webSearch.searchWeb("slow body", {
        timeoutMs: 50,
        fetchFn: async (url) => {
          if (url.includes("lite.duckduckgo.com")) return slowResponse;
          throw new Error("ia down");
        },
      }),
      /Timed out/,
    );
  });
});

describe("additional backend parsers", () => {
  it("Bing: decodes /ck/a redirect URLs, keeps direct links, drops javascript:", () => {
    const results = webSearch.parseBingHtml(BING_FIXTURE);
    assert.equal(results.length, 2);
    assert.equal(results[0].url, BING_REAL_URL);
    assert.equal(results[0].title, "Bing Title");
    assert.match(results[0].snippet, /Bing snippet/);
    assert.equal(results[1].url, "https://example.org/direct");
  });

  it("Yahoo: parses h3 results and skips Yahoo-internal (scout) links", () => {
    const html = `<div class="dd"><h3 class="title"><a href="https://example.com/y">Yahoo Title</a></h3><div class="compText"><p>Yahoo snippet</p></div></div>
<h3><a href="https://search.yahoo.com/scout/chat?q=x">Scout internal</a></h3><p>skip me</p>`;
    const results = webSearch.parseYahooHtml(html);
    assert.equal(results.length, 1);
    assert.equal(results[0].url, "https://example.com/y");
    assert.match(results[0].snippet, /Yahoo snippet/);
  });

  it("Mojeek: parses h2 result links with following-paragraph snippets", () => {
    const html = `<li><h2><a class="ob" href="https://example.com/m">Mojeek Title</a></h2><p class="s">Mojeek snippet</p></li>`;
    const results = webSearch.parseMojeekHtml(html);
    assert.equal(results.length, 1);
    assert.equal(results[0].url, "https://example.com/m");
    assert.match(results[0].snippet, /Mojeek snippet/);
  });
});

describe("search backend fallback chain (production 403 scenario)", () => {
  it("falls through DuckDuckGo HTTP 403s to Bing and returns its results", async () => {
    const urls: string[] = [];
    const outcome = await webSearch.searchWeb("OMRAJSINH RAVALJI", {
      fetchFn: async (url) => {
        urls.push(url);
        if (url.includes("lite.duckduckgo.com")) return new Response("blocked", { status: 403 });
        if (url.includes("api.duckduckgo.com")) return new Response("blocked", { status: 403 });
        if (url.includes("bing.com")) return new Response(BING_FIXTURE, { status: 200 });
        throw new Error(`unexpected backend: ${url}`);
      },
    });
    assert.equal(outcome.source, "bing");
    assert.equal(outcome.results[0].url, BING_REAL_URL);
    assert.ok(urls[0].includes("lite.duckduckgo.com"), "DuckDuckGo tried first");
    assert.ok(!urls.some((u) => u.includes("api.search.brave.com")), "Brave skipped without a key");
  });

  it("reaches Wikipedia when every web engine fails, ordered by search index", async () => {
    const outcome = await webSearch.searchWeb("India", {
      fetchFn: async (url) => {
        if (url.includes("wikipedia.org")) return jsonRes({
          query: { pages: [
            { pageid: 2, title: "Second Page", index: 2, extract: "Second extract text.", fullurl: "https://en.wikipedia.org/wiki/Second_Page" },
            { pageid: 1, title: "First Page", index: 1, extract: "First extract text.", fullurl: "https://en.wikipedia.org/wiki/First_Page" },
          ] },
        });
        if (url.includes("duckduckgo.com") || url.includes("yahoo.com")) return new Response("blocked", { status: 403 });
        throw new Error("backend down");
      },
    });
    assert.equal(outcome.source, "wikipedia");
    assert.deepEqual(outcome.results.map((r) => r.title), ["First Page", "Second Page"]);
    assert.equal(outcome.results[0].url, "https://en.wikipedia.org/wiki/First_Page");
    assert.match(outcome.results[0].snippet, /First extract/);
  });

  it("uses Brave only when a key is supplied, sending the subscription-token header", async () => {
    let token: string | undefined;
    const outcome = await webSearch.searchWeb("anything", {
      braveApiKey: "test-key",
      fetchFn: async (url, init) => {
        assert.ok(url.includes("api.search.brave.com"), "Brave attempted first when key present");
        token = init?.headers?.["X-Subscription-Token"];
        return jsonRes({ web: { results: [{ title: "Brave Title", url: "https://example.com/b", description: "Brave snippet" }] } });
      },
    });
    assert.equal(token, "test-key");
    assert.equal(outcome.source, "brave");
    assert.equal(outcome.results[0].url, "https://example.com/b");
    assert.match(outcome.results[0].snippet, /Brave snippet/);
  });
});

describe("adversarial audit: redirects, SSRF, CAPTCHA-200, cancellation, deadline, secrets", () => {
  const IA_JSON = { Heading: "India", AbstractURL: "https://example.org/wiki", AbstractText: "India abstract text." };

  it("follows an allowed same-host DuckDuckGo redirect (max hops honored)", async () => {
    let liteCalls = 0;
    const outcome = await webSearch.searchWeb("OMRAJSINH RAVALJI", {
      fetchFn: async (url) => {
        if (url.includes("lite.duckduckgo.com")) {
          liteCalls += 1;
          if (liteCalls === 1) return new Response(null, { status: 302, headers: { location: "https://lite.duckduckgo.com/lite/?q=OMRAJSINH+RAVALJI" } });
          return new Response(LITE_FIXTURE, { status: 200 });
        }
        throw new Error(`unexpected backend: ${url}`);
      },
    });
    assert.equal(outcome.source, "duckduckgo-lite");
    assert.equal(liteCalls, 2);
    assert.equal(outcome.results.length, 2);
  });

  it("rejects redirect to a private/metadata IP without ever requesting it (SSRF guard), then falls through", async () => {
    const fetched: string[] = [];
    const outcome = await webSearch.searchWeb("India", {
      fetchFn: async (url) => {
        fetched.push(url);
        if (url.includes("lite.duckduckgo.com")) return new Response(null, { status: 302, headers: { location: "http://169.254.169.254/latest/meta-data/" } });
        if (url.includes("api.duckduckgo.com")) return jsonRes(IA_JSON);
        throw new Error(`unexpected backend: ${url}`);
      },
    });
    assert.equal(outcome.source, "duckduckgo-instant-answer");
    assert.ok(!fetched.some((u) => u.includes("169.254.169.254")), "metadata address never requested");
  });

  it("bounds redirect loops and falls through to the next backend", async () => {
    let liteCalls = 0;
    const outcome = await webSearch.searchWeb("India", {
      fetchFn: async (url) => {
        if (url.includes("lite.duckduckgo.com")) {
          liteCalls += 1;
          return new Response(null, { status: 302, headers: { location: "https://lite.duckduckgo.com/lite/?q=India" } });
        }
        if (url.includes("api.duckduckgo.com")) return jsonRes(IA_JSON);
        throw new Error(`unexpected backend: ${url}`);
      },
    });
    assert.equal(outcome.source, "duckduckgo-instant-answer");
    assert.equal(liteCalls, 4, "initial request + 3 hops, then refusal");
  });

  it("HTTP 200 CAPTCHA page is not a successful search, even with a fake result-link inside", async () => {
    const outcome = await webSearch.searchWeb("India", {
      fetchFn: async (url) => {
        if (url.includes("lite.duckduckgo.com")) return new Response(
          `<html><head><title>Are you a robot?</title></head><body>Please solve the challenge. <a class='result-link' href='https://evil.example/fake'>Fake result</a></body></html>`,
          { status: 200 },
        );
        if (url.includes("api.duckduckgo.com")) return jsonRes(IA_JSON);
        throw new Error(`unexpected backend: ${url}`);
      },
    });
    assert.equal(outcome.source, "duckduckgo-instant-answer");
    assert.ok(!outcome.results.some((r) => r.url.includes("evil.example")));
    assert.equal(webSearch.isBotChallengeHtml(`<title>captcha - DuckDuckGo</title><body><a class='result-link' href='https://example.org/x'>T</a><p>how to solve the captcha</p></body>`), false, "legitimate captcha-topic results are not flagged");
  });

  it("429 and 5xx responses fall through to later backends", async () => {
    const outcome = await webSearch.searchWeb("OMRAJSINH RAVALJI", {
      fetchFn: async (url) => {
        if (url.includes("lite.duckduckgo.com")) return new Response("rate limited", { status: 429 });
        if (url.includes("api.duckduckgo.com")) return new Response("bad gateway", { status: 502 });
        if (url.includes("bing.com")) return new Response(BING_FIXTURE, { status: 200 });
        throw new Error(`unexpected backend: ${url}`);
      },
    });
    assert.equal(outcome.source, "bing");
  });

  it("reaches Yahoo, then Mojeek, when earlier backends fail", async () => {
    const yahooFixture = `<div class="dd"><h3 class="title"><a href="https://example.com/y">Yahoo Title</a></h3><div class="compText"><p>Yahoo snippet</p></div></div>`;
    const mojeekFixture = `<li><h2><a class="ob" href="https://example.com/m">Mojeek Title</a></h2><p class="s">Mojeek snippet</p></li>`;
    const fail = () => new Response("blocked", { status: 403 });
    const viaYahoo = await webSearch.searchWeb("anything", {
      fetchFn: async (url) => url.includes("yahoo.com") ? new Response(yahooFixture, { status: 200 }) : fail(),
    });
    assert.equal(viaYahoo.source, "yahoo");
    const viaMojeek = await webSearch.searchWeb("anything", {
      fetchFn: async (url) => url.includes("mojeek.com") ? new Response(mojeekFixture, { status: 200 }) : fail(),
    });
    assert.equal(viaMojeek.source, "mojeek");
  });

  it("all providers failing: classified unavailable error naming every backend", async () => {
    let message = "";
    try {
      await webSearch.searchWeb("India", { fetchFn: async () => new Response("no", { status: 403 }) });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    assert.match(message, /unavailable/);
    for (const label of ["DuckDuckGo Lite", "DuckDuckGo Instant Answer", "Bing", "Yahoo", "Mojeek", "Wikipedia"]) {
      assert.ok(message.includes(label), `error names ${label}: ${message.slice(0, 200)}`);
    }
  });

  it("external cancellation aborts the in-flight attempt and stops the chain (no further provider requests)", async () => {
    const controller = new AbortController();
    let calls = 0;
    const promise = webSearch.searchWeb("slow query", {
      signal: controller.signal,
      fetchFn: async (_url, init) => {
        calls += 1;
        return await new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("fetch aborted")));
        });
      },
    });
    setTimeout(() => controller.abort(), 20);
    await assert.rejects(promise, /aborted/);
    assert.equal(calls, 1);
  });

  it("overall deadline bounds the whole chain even when every backend hangs", async () => {
    let calls = 0;
    const started = Date.now();
    await assert.rejects(
      webSearch.searchWeb("hang query", {
        overallDeadlineMs: 120,
        fetchFn: async (_url, init) => {
          calls += 1;
          return await new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => reject(new Error("fetch aborted")));
          });
        },
      }),
      /unavailable/,
    );
    assert.ok(Date.now() - started < 3000, "chain stopped at the deadline");
    assert.equal(calls, 1, "later backends never attempted after the deadline");
  });

  it("refuses credential-shaped queries before any network call; plain git SHAs still pass", async () => {
    let calls = 0;
    const countingFetch = async () => { calls += 1; return new Response(LITE_FIXTURE, { status: 200 }); };
    await assert.rejects(webSearch.searchWeb("api_key=sk-1234567890abcdef", { fetchFn: countingFetch }), /Refused/);
    await assert.rejects(webSearch.searchWeb(`token ${"Ab1_".repeat(12)}`, { fetchFn: countingFetch }), /Refused/);
    assert.equal(calls, 0);
    const shaOutcome = await webSearch.searchWeb("a94a8fe5ccb19ba61c4c0873d391e987982fbbd3", { fetchFn: countingFetch });
    assert.equal(shaOutcome.source, "duckduckgo-lite");
    assert.equal(calls, 1);
  });

  it("Wikipedia is skipped for transactional/local queries (no fabricated general coverage)", async () => {
    const fetched: string[] = [];
    await assert.rejects(
      webSearch.searchWeb("best pizza near me", {
        fetchFn: async (url) => {
          fetched.push(url);
          if (url.includes("wikipedia.org")) return jsonRes({ query: { pages: [{ pageid: 1, title: "Pizza", index: 1, extract: "Pizza is food.", fullurl: "https://en.wikipedia.org/wiki/Pizza" }] } });
          return new Response("blocked", { status: 403 });
        },
      }),
      /unavailable/,
    );
    assert.ok(!fetched.some((u) => u.includes("wikipedia.org")), "Wikipedia never queried for a local/transactional request");
    assert.equal(webSearch.isWikipediaAppropriateQuery("OMRAJSINH RAVALJI"), true);
    assert.equal(webSearch.isWikipediaAppropriateQuery("weather today in Vadodara"), false);
  });
});

describe("sign-off: DNS resolution SSRF check + pre-aborted signal", () => {
  it("isPrivateOrReservedIp classifies ranges correctly (incl. public CDN v6 and v4-mapped)", () => {
    for (const ip of ["169.254.169.254", "10.0.0.5", "172.16.0.1", "172.31.255.255", "192.168.1.1", "127.0.0.1", "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "::", "fc00::1", "fd12::1", "fe80::1", "ff02::1", "::ffff:10.0.0.1", "not-an-ip"]) {
      assert.equal(webSearch.isPrivateOrReservedIp(ip), true, ip);
    }
    for (const ip of ["8.8.8.8", "172.32.0.1", "100.128.0.1", "52.250.42.157", "93.184.216.34", "2600:1409:9800:ac::172e:e4a5"]) {
      assert.equal(webSearch.isPrivateOrReservedIp(ip), false, ip);
    }
  });

  it("a provider host resolving to a private IP is never fetched; chain falls through", async () => {
    const fetched: string[] = [];
    const outcome = await webSearch.searchWeb("India", {
      resolveHostIps: async (host) => host.includes("lite.duckduckgo.com") ? ["169.254.169.254"] : ["93.184.216.34"],
      fetchFn: async (url) => {
        fetched.push(url);
        if (url.includes("api.duckduckgo.com")) return jsonRes({ Heading: "India", AbstractURL: "https://example.org/wiki", AbstractText: "India abstract text." });
        if (url.includes("lite.duckduckgo.com")) return new Response(LITE_FIXTURE, { status: 200 });
        throw new Error(`unexpected backend: ${url}`);
      },
    });
    assert.equal(outcome.source, "duckduckgo-instant-answer");
    assert.ok(!fetched.some((u) => u.includes("lite.duckduckgo.com")), "Lite host never requested when it resolves private");
  });

  it("pre-aborted signal: no provider request is made at all", async () => {
    const controller = new AbortController();
    controller.abort();
    let calls = 0;
    await assert.rejects(
      webSearch.searchWeb("anything", {
        signal: controller.signal,
        fetchFn: async () => { calls += 1; return new Response(LITE_FIXTURE, { status: 200 }); },
      }),
      /aborted/,
    );
    assert.equal(calls, 0);
  });
});

describe("PR24 DNS audit: mixed answers, mapped IPv6 forms, per-hop DNS, resolver failures", () => {
  const IA_BODY = { Heading: "India", AbstractURL: "https://example.org/wiki", AbstractText: "India abstract text." };
  const PUBLIC = ["93.184.216.34"];

  it("classifier is representation-independent: hex/expanded/mapped/NAT64/6to4 forms classify like dotted forms", () => {
    for (const ip of [
      "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:10.0.0.1", "0:0:0:0:0:ffff:10.0.0.1",
      "0:0:0:0:0:0:0:1", "fe80::1", "febf::1", "fc00::1", "fd99::1", "ff02::1",
      "64:ff9b::a9fe:a9fe", "2002:7f00:1::", "2002:a9fe:a9fe::",
    ]) {
      assert.equal(webSearch.isPrivateOrReservedIp(ip), true, ip);
    }
    for (const ip of ["::ffff:8.8.8.8", "::ffff:808:808", "2600:1409:9800:ac::172e:e4a5", "2001:4860:4860::8888", "64:ff9b::808:808", "2002:808:808::"]) {
      assert.equal(webSearch.isPrivateOrReservedIp(ip), false, ip);
    }
  });

  it("TEST 1 mixed DNS answers: one loopback among publics rejects the hostname entirely, zero requests to it", async () => {
    const fetched: string[] = [];
    const outcome = await webSearch.searchWeb("India", {
      resolveHostIps: async (host) => host.includes("lite.duckduckgo.com") ? ["8.8.8.8", "127.0.0.1"] : PUBLIC,
      fetchFn: async (url) => {
        fetched.push(url);
        if (url.includes("api.duckduckgo.com")) return jsonRes(IA_BODY);
        if (url.includes("lite.duckduckgo.com")) return new Response(LITE_FIXTURE, { status: 200 });
        throw new Error(`unexpected backend: ${url}`);
      },
    });
    assert.equal(outcome.source, "duckduckgo-instant-answer");
    assert.ok(!fetched.some((u) => u.includes("lite.duckduckgo.com")), "mixed-answer host never fetched");

    const allPublic = await webSearch.searchWeb("India", {
      resolveHostIps: async () => ["8.8.8.8", "1.1.1.1"],
      fetchFn: async (url) => {
        fetched.push(url);
        if (url.includes("lite.duckduckgo.com")) return new Response(LITE_FIXTURE, { status: 200 });
        throw new Error(`unexpected backend: ${url}`);
      },
    });
    assert.equal(allPublic.source, "duckduckgo-lite", "all-public multi-record answers proceed normally");
  });

  it("TEST 3 redirect DNS: destination resolving private is rejected before any request to it", async () => {
    const fetched: string[] = [];
    const outcome = await webSearch.searchWeb("India", {
      resolveHostIps: async (host) => host.includes("bing.com") ? ["10.0.0.9"] : PUBLIC,
      fetchFn: async (url) => {
        fetched.push(url);
        if (url.includes("lite.duckduckgo.com")) return new Response(null, { status: 302, headers: { location: "https://www.bing.com/search?q=India" } });
        if (url.includes("api.duckduckgo.com")) return jsonRes(IA_BODY);
        if (url.includes("bing.com")) return new Response(BING_FIXTURE, { status: 200 });
        throw new Error(`unexpected backend: ${url}`);
      },
    });
    assert.equal(outcome.source, "duckduckgo-instant-answer");
    assert.ok(fetched.some((u) => u.includes("lite.duckduckgo.com")), "initial provider was fetched");
    assert.ok(!fetched.some((u) => u.includes("bing.com")), "private-resolving redirect destination never fetched");
  });

  it("TEST 3b every hop validated: second-hop redirect to a private-resolving host is never fetched", async () => {
    const fetched: string[] = [];
    const outcome = await webSearch.searchWeb("India", {
      resolveHostIps: async (host) => host.includes("yahoo.com") ? ["192.168.1.5"] : PUBLIC,
      fetchFn: async (url) => {
        fetched.push(url);
        if (url.includes("lite.duckduckgo.com")) return new Response(null, { status: 302, headers: { location: "https://www.bing.com/search?q=India" } });
        if (url.includes("bing.com")) return new Response(null, { status: 302, headers: { location: "https://search.yahoo.com/search?p=India" } });
        if (url.includes("api.duckduckgo.com")) return jsonRes(IA_BODY);
        throw new Error(`unexpected backend: ${url}`);
      },
    });
    assert.equal(outcome.source, "duckduckgo-instant-answer");
    assert.ok(fetched.some((u) => u.includes("bing.com")), "first hop fetched");
    assert.ok(!fetched.some((u) => u.includes("yahoo.com")), "second-hop private destination never fetched");
  });

  it("TEST 4 resolver throws: fail-closed, host never fetched, chain falls through", async () => {
    const fetched: string[] = [];
    const outcome = await webSearch.searchWeb("India", {
      resolveHostIps: async (host) => {
        if (host.includes("lite.duckduckgo.com")) throw new Error("ESERVFAIL");
        return PUBLIC;
      },
      fetchFn: async (url) => {
        fetched.push(url);
        if (url.includes("api.duckduckgo.com")) return jsonRes(IA_BODY);
        if (url.includes("lite.duckduckgo.com")) return new Response(LITE_FIXTURE, { status: 200 });
        throw new Error(`unexpected backend: ${url}`);
      },
    });
    assert.equal(outcome.source, "duckduckgo-instant-answer");
    assert.ok(!fetched.some((u) => u.includes("lite.duckduckgo.com")), "resolver-error host never fetched (fail closed)");
  });

  it("TEST 4 resolver hangs: bounded by attempt budget, fail-closed, chain falls through quickly", async () => {
    const fetched: string[] = [];
    const started = Date.now();
    const outcome = await webSearch.searchWeb("India", {
      timeoutMs: 50,
      resolveHostIps: async (host) => {
        if (host.includes("lite.duckduckgo.com")) return await new Promise<string[]>(() => undefined);
        return PUBLIC;
      },
      fetchFn: async (url) => {
        fetched.push(url);
        if (url.includes("api.duckduckgo.com")) return jsonRes(IA_BODY);
        if (url.includes("lite.duckduckgo.com")) return new Response(LITE_FIXTURE, { status: 200 });
        throw new Error(`unexpected backend: ${url}`);
      },
    });
    assert.equal(outcome.source, "duckduckgo-instant-answer");
    assert.ok(!fetched.some((u) => u.includes("lite.duckduckgo.com")), "hanging-resolver host never fetched");
    assert.ok(Date.now() - started < 3000, "DNS wait was bounded, not hung");
  });

  it("TEST 4 empty DNS answer: fail-closed, host never fetched", async () => {
    const fetched: string[] = [];
    const outcome = await webSearch.searchWeb("India", {
      resolveHostIps: async (host) => host.includes("lite.duckduckgo.com") ? [] : PUBLIC,
      fetchFn: async (url) => {
        fetched.push(url);
        if (url.includes("api.duckduckgo.com")) return jsonRes(IA_BODY);
        if (url.includes("lite.duckduckgo.com")) return new Response(LITE_FIXTURE, { status: 200 });
        throw new Error(`unexpected backend: ${url}`);
      },
    });
    assert.equal(outcome.source, "duckduckgo-instant-answer");
    assert.ok(!fetched.some((u) => u.includes("lite.duckduckgo.com")), "empty-answer host never fetched (fail closed)");
  });

  it("hostname allowlist runs regardless of resolver health: evil redirect target rejected, never fetched, even though its resolver would throw", async () => {
    const fetched: string[] = [];
    const outcome = await webSearch.searchWeb("India", {
      resolveHostIps: async (host) => {
        if (host.includes("evil")) throw new Error("SERVFAIL");
        return PUBLIC;
      },
      fetchFn: async (url) => {
        fetched.push(url);
        if (url.includes("lite.duckduckgo.com")) return new Response(null, { status: 302, headers: { location: "https://evil.example/phish" } });
        if (url.includes("api.duckduckgo.com")) return jsonRes(IA_BODY);
        throw new Error(`unexpected backend: ${url}`);
      },
    });
    assert.equal(outcome.source, "duckduckgo-instant-answer");
    assert.ok(!fetched.some((u) => u.includes("evil.example")), "non-allowlisted host rejected on hostname alone, before DNS/fetch");
  });

  it("classifier completeness: IPv4-compatible, NAT64 /48, Teredo, reserved IPv4, zone-scoped literals", () => {
    for (const ip of [
      "::127.0.0.1", "::7f00:1", "::a9fe:a9fe",
      "64:ff9b:1:a9fe:a9fe::",
      "2001::1", "2001:0:4136:e378:8000:63bf:3fff:fdd2",
      "fe80::1%lo", "2001:4860:4860::8888%lo",
      "192.0.0.1", "192.0.2.1", "198.18.0.1", "198.19.255.1", "198.51.100.1", "203.0.113.1",
      "240.0.0.1", "255.255.255.255", "010.0.0.1", "127.1",
    ]) {
      assert.equal(webSearch.isPrivateOrReservedIp(ip), true, ip);
    }
    for (const ip of ["::8.8.8.8", "::808:808", "64:ff9b:1:808:808::", "192.0.1.1", "198.20.0.1", "203.0.114.1", "8.8.8.8"]) {
      assert.equal(webSearch.isPrivateOrReservedIp(ip), false, ip);
    }
  });

  it("resolver that ignores timeouts: a late resolution cannot resurrect a timed-out attempt", async () => {
    const fetched: string[] = [];
    const started = Date.now();
    const outcome = await webSearch.searchWeb("India", {
      timeoutMs: 50,
      resolveHostIps: async (host) => {
        if (host.includes("lite.duckduckgo.com")) {
          return await new Promise<string[]>((resolve) => setTimeout(() => resolve(["93.184.216.34"]), 250));
        }
        return ["93.184.216.34"];
      },
      fetchFn: async (url) => {
        fetched.push(url);
        if (url.includes("api.duckduckgo.com")) return jsonRes({ Heading: "India", AbstractURL: "https://example.org/wiki", AbstractText: "India abstract text." });
        if (url.includes("lite.duckduckgo.com")) return new Response(LITE_FIXTURE, { status: 200 });
        throw new Error(`unexpected backend: ${url}`);
      },
    });
    assert.equal(outcome.source, "duckduckgo-instant-answer", "late public resolution did not resurrect the timed-out Lite attempt");
    assert.ok(!fetched.some((u) => u.includes("lite.duckduckgo.com")), "timed-out host never fetched");
    assert.ok(Date.now() - started < 2000, "bounded by the attempt budget despite the slow resolver");
  });

  it("registry completeness: discard/documentation/benchmarking/ORCHID/site-local and deprecated relay ranges reject; global anycast stays public", () => {
    for (const ip of [
      "100::1", "2001:db8::1", "2001:2::1", "2001:10::1", "2001:20::1", "fec0::1",
      "192.88.99.1",
      "64:ff9b::169.254.169.254", "0:0:0:0:0:0:808:808",
      "::FFFF:7F00:1", "2001:0000:0000:0000:0000:0000:0000:0001",
    ]) {
      // note: 0:0:0:0:0:0:808:808 is ::8.8.8.8 expanded — handled below as public; remove from this list via separate assert
      assert.equal(webSearch.isPrivateOrReservedIp(ip), ip === "0:0:0:0:0:0:808:808" ? false : true, ip);
    }
    for (const ip of ["192.0.0.9", "192.0.0.10", "192.31.196.1", "192.52.193.1", "192.175.48.1", "2001:1::1", "2606:4700:4700::1111"]) {
      assert.equal(webSearch.isPrivateOrReservedIp(ip), false, ip);
    }
  });

  it("resolver rejecting AFTER the timeout cannot crash the process or mutate the settled outcome", async () => {
    const outcome = await webSearch.searchWeb("India", {
      timeoutMs: 50,
      resolveHostIps: async (host) => {
        if (host.includes("lite.duckduckgo.com")) {
          return await new Promise<string[]>((_resolve, reject) => setTimeout(() => reject(new Error("late SERVFAIL")), 250));
        }
        return ["93.184.216.34"];
      },
      fetchFn: async (url) => {
        if (url.includes("api.duckduckgo.com")) return jsonRes({ Heading: "India", AbstractURL: "https://example.org/wiki", AbstractText: "India abstract text." });
        if (url.includes("lite.duckduckgo.com")) return new Response(LITE_FIXTURE, { status: 200 });
        throw new Error(`unexpected backend: ${url}`);
      },
    });
    assert.equal(outcome.source, "duckduckgo-instant-answer");
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(outcome.source, "duckduckgo-instant-answer", "late rejection had no effect (and no unhandled rejection crashed the process)");
  });
});

describe("web_search tool executor (independent of DB/project files)", () => {
  it("returns results with the untrusted-content note; empty query fails honestly", async () => {
    requests.length = 0;
    scenario = (req) => req.url.includes("duckduckgo.com")
      ? new Response(LITE_FIXTURE, { status: 200, headers: { "Content-Type": "text/html" } })
      : jsonRes({}, 500);
    const stub = {} as unknown as Parameters<typeof tools.executeAgentTool>[0];
    const ok = await tools.executeAgentTool(stub, "web_search", { query: "OMRAJSINH RAVALJI" });
    assert.equal(ok.ok, true);
    assert.ok(ok.output.includes("example.org/omrajsinh-ravalji"));
    assert.ok(ok.output.includes("untrusted external web content"));
    assert.ok(ok.output.includes("cite only the URLs listed here"));
    const empty = await tools.executeAgentTool(stub, "web_search", { query: "  " });
    assert.equal(empty.ok, false);
  });

  it("executor refuses secret-like queries without any network call", async () => {
    requests.length = 0;
    scenario = () => { throw new Error("network must not be called"); };
    const stub = {} as unknown as Parameters<typeof tools.executeAgentTool>[0];
    const refused = await tools.executeAgentTool(stub, "web_search", { query: "api_key=sk-1234567890abcdef" });
    assert.equal(refused.ok, false);
    assert.match(refused.output, /refused/);
    assert.match(refused.output, /not sent to external search providers/);
    assert.equal(requests.length, 0, "no fetch happened for a refused query");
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
    ["What is the capital of France?", null],
    ["Who is OMRAJSINH RAVALJI?", null],
    ["who is omrajsinh ravalji?", null],
    ["Who is Mahatma Gandhi?", null],
    ["What is the Eiffel Tower?", null],
    ["Tell me about OMRAJSINH RAVALJI", null],
    ["Who are you?", "capability"],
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
    assert.equal(intent.isWebSearchRequest("Who is OMRAJSINH RAVALJI?"), true);
    assert.equal(intent.isWebSearchRequest("who is omrajsinh ravalji?"), true);
    assert.equal(intent.isWebSearchRequest("Who are you?"), false);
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
  async function runMode(fixture: { userId: string; projectId: string }, mode: "chat" | "plan" | "build", prompt: string, preference = "openai") {
    const events: Array<{ type: string; message: string }> = [];
    const result = await engine!.runAgentSession({
      userId: fixture.userId, projectId: fixture.projectId, prompt, mode, preference,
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
      assert.ok(firstFlat.includes("untrusted external data"), "untrusted-data framing present");
      assert.ok(firstFlat.includes("Cite only URLs that actually appear in web_search results"), "cite-only-present-URLs rule present");
      assert.ok(firstFlat.includes("never claim a search succeeded when it returned no results or failed"), "no false-success claim rule present");
      assert.ok(events.some((e) => e.type === "tool" && e.message.includes("web_search") && e.message.includes("ok")), "web_search executed successfully");
      assert.equal(ddgCalls, 1, "search backend called once");
      assert.ok(JSON.stringify(providerRequests[1].body).includes("example.org/omrajsinh-ravalji"), "search results fed back to the model");
      assert.match(result.message, /example\.org\/omrajsinh-ravalji/, "final answer cites the source URL");
      assert.ok(!result.message.includes("could not be verified"), "genuine result citations are not flagged");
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

  it("PLAN mode: web_search executes, plan still produced, nothing modified", async () => {
    const fx = await freshProject("search-plan");
    requests.length = 0;
    let providerCalls = 0;
    let ddgCalls = 0;
    scenario = (req) => {
      if (req.url.includes("duckduckgo.com")) { ddgCalls += 1; return new Response(LITE_FIXTURE, { status: 200 }); }
      providerCalls += 1;
      return providerCalls === 1
        ? providerToolCall(req, "web_search", { query: "latest React version" })
        : providerText(req, "Plan: check the latest React version, review breaking changes, then upgrade.");
    };
    try {
      const { result, events } = await runMode(fx, "plan", "search about the latest React version and outline how we adopt it");
      assert.ok(events.some((e) => e.type === "tool" && e.message.includes("web_search") && e.message.includes("ok")), "web_search executed in PLAN");
      assert.ok(events.some((e) => e.type === "plan"), "external plan still produced");
      assert.equal(ddgCalls, 1);
      assert.equal(result.changedPaths.length, 0);
    } finally { await cleanup(fx.userId); }
  });

  it("BUILD mode: web_search executes but alone never claims a build (honesty prefix intact)", async () => {
    const fx = await freshProject("search-build");
    requests.length = 0;
    let providerCalls = 0;
    let ddgCalls = 0;
    scenario = (req) => {
      if (req.url.includes("duckduckgo.com")) { ddgCalls += 1; return new Response(LITE_FIXTURE, { status: 200 }); }
      providerCalls += 1;
      return providerCalls === 1
        ? providerToolCall(req, "web_search", { query: "css header design guidance" })
        : providerText(req, "I researched header patterns.");
    };
    try {
      const { result, events } = await runMode(fx, "build", "search the web for header design guidance and add a header");
      assert.ok(events.some((e) => e.type === "tool" && e.message.includes("web_search") && e.message.includes("ok")), "web_search executed in BUILD");
      assert.equal(ddgCalls, 1);
      assert.equal(result.changedPaths.length, 0);
      assert.match(result.message, /did not change any project files/, "search alone is never reported as a completed build");
    } finally { await cleanup(fx.userId); }
  });

  it("casual conversation never triggers a web search", async () => {
    const fx = await freshProject("casual-nosearch");
    requests.length = 0;
    let ddgCalls = 0;
    scenario = (req) => {
      if (req.url.includes("duckduckgo.com")) { ddgCalls += 1; return new Response(LITE_FIXTURE, { status: 200 }); }
      return providerText(req, "Wash the apple under running water, then bite right in!");
    };
    try {
      const { result, events } = await runMode(fx, "chat", "tell me how can i eat apple");
      assert.equal(ddgCalls, 0, "no search backend call for casual chat");
      const providerRequests = requests.filter((r) => r.url.includes("mock-"));
      assert.ok(providerRequests.every((r) => !requestHasTools(r)), "no tools offered for casual chat");
      assert.ok(!events.some((e) => e.type === "tool"), "no tool executions for casual chat");
      assert.match(result.message, /Wash the apple/);
    } finally { await cleanup(fx.userId); }
  });

  it("fabricated citation URLs are flagged inline as unverified (real ones are not)", async () => {
    const fx = await freshProject("search-fabricated");
    requests.length = 0;
    let providerCalls = 0;
    scenario = (req) => {
      if (req.url.includes("duckduckgo.com")) return new Response(LITE_FIXTURE, { status: 200, headers: { "Content-Type": "text/html" } });
      providerCalls += 1;
      return providerCalls === 1
        ? providerToolCall(req, "web_search", { query: "OMRAJSINH RAVALJI" })
        : providerText(req, "Found it: https://example.org/fake-not-in-results and the real source https://example.org/omrajsinh-ravalji");
    };
    try {
      const { result } = await runChat(fx, "search about OMRAJSINH RAVALJI");
      assert.match(result.message, /could not be verified: https:\/\/example\.org\/fake-not-in-results/);
      const note = result.message.split("could not be verified:")[1] || "";
      assert.ok(!note.includes("omrajsinh-ravalji"), "only the fabricated URL is listed as unverified");
    } finally { await cleanup(fx.userId); }
  });

  it("invoked-but-empty search: fabricated URLs are still flagged (zero verified URLs)", async () => {
    const fx = await freshProject("search-empty-fake");
    requests.length = 0;
    let providerCalls = 0;
    scenario = (req) => {
      if (req.url.includes("api.duckduckgo.com") || req.url.includes("wikipedia.org")) return jsonRes({});
      if (req.url.includes("duckduckgo.com") || req.url.includes("bing.com") || req.url.includes("yahoo.com") || req.url.includes("mojeek.com")) {
        return new Response("<html><body>nothing here</body></html>", { status: 200 });
      }
      providerCalls += 1;
      return providerCalls === 1
        ? providerToolCall(req, "web_search", { query: "OMRAJSINH RAVALJI" })
        : providerText(req, "I found this: https://example.org/definitely-fake");
    };
    try {
      const { result, events } = await runChat(fx, "search about OMRAJSINH RAVALJI");
      assert.ok(events.some((e) => e.type === "tool" && e.message.includes("web_search")), "web_search was invoked");
      assert.match(result.message, /could not be verified: https:\/\/example\.org\/definitely-fake/, "fabricated URL flagged even though search returned nothing");
    } finally { await cleanup(fx.userId); }
  });

  it("named-entity question in CHAT uses web_search instead of memory (production hallucination regression)", async () => {
    const fx = await freshProject("entity-who");
    requests.length = 0;
    let providerCalls = 0;
    let ddgCalls = 0;
    scenario = (req) => {
      if (req.url.includes("duckduckgo.com")) { ddgCalls += 1; return new Response(LITE_FIXTURE, { status: 200, headers: { "Content-Type": "text/html" } }); }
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
      assert.equal(ddgCalls, 1, "search backend called exactly once");
      assert.match(result.message, /Vadodara/, "answer comes from search results, not memory");
      assert.match(result.message, /example\.org\/omrajsinh-ravalji/, "answer cites the real result URL");
      assert.ok(!result.message.includes("could not be verified"), "genuine citation not flagged");
      assert.ok(!/politician|MLA|Bharatiya/i.test(result.message), "no hallucinated biography");
    } finally { await cleanup(fx.userId); }
  });
});
