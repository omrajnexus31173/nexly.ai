// Unified web search orchestration for the agent.
//
// One entry point (`searchWeb`) over five providers (see
// search-providers.ts): Firecrawl (primary general search +
// scraping), Tavily and Exa (AI/semantic research), SerpApi (Google
// SERP discovery, conserved as a late fallback), and Wikipedia
// (supplementary encyclopedic knowledge via the official MediaWiki
// Action API, no key required). There is no Brave Search anywhere.
//
// Selection is deterministic and quota-aware:
// - Research-intent queries prefer Exa/Tavily; general/current
//   queries prefer Firecrawl, then Tavily, SerpApi, Exa.
// - Only providers with a configured key are called (Wikipedia
//   needs none); providers in cooldown after quota/rate-limit/auth
//   failures are skipped instead of hammered.
// - For encyclopedic-appropriate queries Wikipedia runs once in
//   parallel as a supplement; results are merged and de-duplicated
//   by canonical URL with the primary provider's ranking preserved.
// - Fallback is sequential and bounded (30s overall deadline): the
//   first provider returning results wins; abort always stops
//   everything. If every provider fails, the caller gets an honest
//   error listing each failure — never fabricated results.
//
// `scrapeWebpage` remains Firecrawl-backed for arbitrary pages;
// wikipedia.org URLs are served by the MediaWiki API directly
// (free, attributed CC BY-SA), falling back to Firecrawl on error.
import { isIP } from "node:net";
import {
  clampMaxBytes,
  clampMaxResults,
  containsSecretLikeQuery,
  decodeHtmlEntities,
  fetchWikipediaArticle,
  getSearchProviderStats,
  isWikipediaAppropriateQuery,
  parseFirecrawlSearchResults,
  parseWikipediaSearchJson,
  ProviderSearchError,
  PROVIDER_LABELS,
  PROVIDER_TIMEOUTS_MS,
  providerCoolingDown,
  readBodyCapped,
  recordProviderAttempt,
  recordProviderFailure,
  recordProviderSuccess,
  resetSearchProviderStats,
  resolveProviderKey,
  sanitizeHttpUrl,
  searchExa,
  searchFirecrawl,
  searchSerpApi,
  searchTavily,
  searchWikipedia,
  stripHtml,
  wikipediaTitleFromUrl,
  withTimeout,
} from "./search-providers";
import type {
  FetchFn,
  ProviderCallOptions,
  ProviderResult,
  SearchProviderName,
} from "./search-providers";

export {
  containsSecretLikeQuery,
  decodeHtmlEntities,
  getSearchProviderStats,
  isWikipediaAppropriateQuery,
  parseFirecrawlSearchResults,
  parseWikipediaSearchJson,
  ProviderSearchError,
  resetSearchProviderStats,
  sanitizeHttpUrl,
  stripHtml,
};
export type { FetchFn, ProviderCallOptions, ProviderResult, SearchProviderName };

export interface WebSearchResult {
  title: string;
  url: string;
  snippet: string;
  provider?: SearchProviderName;
  score?: number;
}

export interface WebSearchOutcome {
  query: string;
  source: "firecrawl" | "tavily" | "exa" | "serpapi" | "wikipedia" | "multi" | "none";
  results: WebSearchResult[];
}

export interface WebScrapeOutcome {
  url: string;
  title: string;
  description: string;
  markdown: string;
  truncated: boolean;
  statusCode?: number;
  provider?: "firecrawl" | "wikipedia";
  attribution?: string;
}

export interface SearchWebOptions extends ProviderCallOptions {
  overallDeadlineMs?: number;
  /** Explicit provider chain (order respected); defaults to intent-based planning. */
  providers?: SearchProviderName[];
}

// Raised when no search provider is configured for a query: a
// deployment/configuration problem the site owner must fix.
export class WebSearchConfigError extends Error {
  readonly code = "web_search_not_configured";
  constructor(message?: string) {
    super(message ?? "Web search is not configured on this server: FIRECRAWL_API_KEY is not set. Add a Firecrawl API key to the server environment (see .env.example).");
    this.name = "WebSearchConfigError";
  }
}

const FIRECRAWL_BASE_URL = "https://api.firecrawl.dev";
const MAX_QUERY_CHARS = 500;
const MAX_SCRAPE_CHARS = 12_000;
const DEFAULT_SCRAPE_TIMEOUT_MS = 30_000;
const DEFAULT_OVERALL_DEADLINE_MS = 30_000;
const HARD_OVERALL_DEADLINE_MS = 60_000;

function parseIpv6Groups(ip: string): number[] | null {
  let text = ip.toLowerCase();
  const dotted = text.match(/(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (dotted) {
    const bytes = dotted.slice(1).map(Number);
    if (bytes.some((b) => b > 255)) return null;
    const hex = bytes.map((b) => b.toString(16).padStart(2, "0")).join("");
    text = `${text.slice(0, dotted.index)}${hex.slice(0, 4)}:${hex.slice(4)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const parsePart = (part: string): number[] | null => {
    if (!part) return [];
    const groups = part.split(":").map((g) => parseInt(g, 16));
    return groups.every((g) => Number.isInteger(g) && g >= 0 && g <= 0xffff) ? groups : null;
  };
  const head = parsePart(halves[0]);
  if (!head) return null;
  if (halves.length === 1) return head.length === 8 ? head : null;
  const tail = parsePart(halves[1]);
  if (!tail) return null;
  const missing = 8 - head.length - tail.length;
  if (missing < 1) return null;
  return [...head, ...Array(missing).fill(0), ...tail];
}
export function isPrivateOrReservedIp(ip: string): boolean {
  // Zone-scoped literals (fe80::1%lo) are never legitimate DNS
  // answers for provider hosts; fail closed on them outright
  // (Node's isIP accepts zones and parseInt would tolerate "%").
  if (ip.includes("%")) return true;
  const version = isIP(ip);
  if (version === 4) {
    const [a, b, c, d] = ip.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224
      || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168)
      || (a === 169 && b === 254)
      || (a === 100 && b >= 64 && b <= 127)
      // 192.0.0.0/24 is special-purpose except PCP anycast .9/.10,
      // which the registry marks globally reachable (kept public).
      || (a === 192 && b === 0 && c === 0 && d !== 9 && d !== 10)
      || (a === 192 && b === 88 && c === 99)
      || (a === 192 && b === 0 && c === 2)
      || (a === 198 && (b === 18 || b === 19))
      || (a === 198 && b === 51 && c === 100)
      || (a === 203 && b === 0 && c === 113);
  }
  if (version === 6) {
    // Representation-independent classification on numeric groups,
    // so compressed, expanded, dotted-embedded, and hex-form
    // spellings of the same address classify identically
    // (::1 == 0:0:0:0:0:0:0:1, ::ffff:127.0.0.1 == ::ffff:7f00:1).
    const g = parseIpv6Groups(ip);
    if (!g) return true;
    const [g0, g1, g2, g3, g4, g5, g6, g7] = g;
    const embeddedV4 = (hi: number, lo: number) => `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
    const isMapped = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff;
    const isIpv4Compatible = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0;
    const isNat64WellKnown = g0 === 0x64 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0;
    const isNat64Local48 = g0 === 0x64 && g1 === 0xff9b && g2 === 0x0001;
    if (isMapped || isIpv4Compatible || isNat64WellKnown) return isPrivateOrReservedIp(embeddedV4(g6, g7));
    if (isNat64Local48) return isPrivateOrReservedIp(embeddedV4(g3, g4));
    if (g0 === 0x2001 && g1 === 0) return true; // Teredo 2001::/32 embeds obscured IPv4; never a legitimate provider destination
    if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) return true; // 100::/64 discard-only
    if (g0 === 0x2001 && g1 === 0x0db8) return true; // 2001:db8::/32 documentation
    if (g0 === 0x2001 && g1 === 0x0002 && g2 === 0) return true; // 2001:2::/48 benchmarking
    if (g0 === 0x2001 && (g1 & 0xfff0) === 0x0010) return true; // 2001:10::/28 ORCHID (deprecated)
    if (g0 === 0x2001 && (g1 & 0xfff0) === 0x0020) return true; // 2001:20::/28 ORCHIDv2
    if ((g0 & 0xffc0) === 0xfec0) return true; // fec0::/10 site-local (deprecated)
    if (g0 === 0x2002) return isPrivateOrReservedIp(embeddedV4(g1, g2)); // 6to4 embeds its v4 site in g1-g2
    if (g.every((x) => x === 0)) return true; // :: unspecified
    if (g[7] === 1 && g.slice(0, 7).every((x) => x === 0)) return true; // ::1 loopback
    if ((g0 & 0xfe00) === 0xfc00) return true; // fc00::/7 unique-local
    if ((g0 & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((g0 & 0xff00) === 0xff00) return true; // ff00::/8 multicast
    return false;
  }
  return true;
}

// FAIL-CLOSED policy (changed explicitly in the DNS security
// follow-up; PR #24 failed open on resolver errors): any resolver
// throw, timeout (bounded by the caller's remaining attempt
// budget), or empty answer rejects the attempt WITHOUT fetching.
// Rationale: fail-open let a DNS interferer skip the check by
// inducing a lookup error while the fetch re-resolved privately;
// and a real fetch needs the same resolver, so a broken resolver
// fails the attempt either way. Hostname allowlisting always runs
// before this function, independent of resolver health.
// Scrape targets must be public web pages: Firecrawl fetches on our
// behalf, so localhost/internal names, embedded credentials, and
// private/reserved IP literals (including obfuscated IPv4 forms,
// which the URL parser normalizes before this check) are refused
// before any network call. Hostname DNS is Firecrawl-side; literal
// rejections here stop the obvious SSRF-by-proxy cases.
export function validateScrapeUrl(rawUrl: string): string | null {
  const cleaned = sanitizeHttpUrl(rawUrl.trim());
  if (!cleaned) return null;
  let parsed: URL;
  try { parsed = new URL(cleaned); } catch { return null; }
  if (parsed.username || parsed.password) return null;
  const host = parsed.hostname.toLowerCase();
  if (!host || host.includes("%")) return null;
  if (
    host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")
    || host.endsWith(".internal") || host.endsWith(".home") || host.endsWith(".corp")
    || host.endsWith(".lan") || host.endsWith(".intranet")
  ) return null;
  const bareHost = host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
  if (isIP(bareHost) && isPrivateOrReservedIp(bareHost)) return null;
  return parsed.toString();
}
function firecrawlStatusMessage(label: string, status: number, payload: Record<string, unknown> | null): string {
  const detail = typeof payload?.error === "string" ? `: ${stripHtml(payload.error).slice(0, 160)}` : "";
  if (status === 401 || status === 403) return `${label} authentication failed (HTTP ${status})${detail} — check that FIRECRAWL_API_KEY is set and valid`;
  if (status === 402) return `${label} insufficient credits (HTTP 402)${detail} — the monthly credit allowance may be exhausted`;
  if (status === 429) return `${label} rate limited (HTTP 429)${detail} — try again shortly`;
  if (status === 408) return `${label} timed out upstream (HTTP 408)${detail}`;
  if (status >= 500) return `${label} upstream unavailable (HTTP ${status})${detail}`;
  return `${label} request rejected (HTTP ${status})${detail}`;
}

// One Firecrawl API call: authenticated POST, capped body read,
// caller-abort/timeout awareness, and status-based error mapping
// (auth, credits, rate limits are reported distinctly).
async function postFirecrawl(
  path: string,
  payload: Record<string, unknown>,
  opts: { apiKey: string; fetchFn: FetchFn; timeoutMs: number; maxBytes: number; signal?: AbortSignal; label: string },
): Promise<Record<string, unknown>> {
  const { label } = opts;
  if (opts.signal?.aborted) throw new Error(`${label} aborted`);
  const tw = withTimeout(opts.signal, opts.timeoutMs);
  let res: Response;
  let text: string;
  try {
    res = await opts.fetchFn(`${FIRECRAWL_BASE_URL}${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${opts.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: tw.signal,
    });
    text = await readBodyCapped(res, opts.maxBytes, label);
  } catch (error) {
    if (opts.signal?.aborted) throw new Error(`${label} aborted`);
    if (tw.timedOut()) throw new Error(`${label} timed out after ${opts.timeoutMs}ms`);
    throw new Error(`${label} network error: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    tw.cleanup();
  }
  let parsed: unknown = null;
  try { parsed = JSON.parse(text); } catch { parsed = null; }
  const obj = parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : null;
  if (res.status >= 400 || obj?.success === false) {
    throw new Error(firecrawlStatusMessage(label, res.status, obj));
  }
  if (!obj) throw new Error(`${label} returned an unreadable response (HTTP ${res.status})`);
  return obj;
}
// ---------------- orchestration ----------------

const RESEARCH_SIGNAL = /\b(research|deep dive|deep-dive|in-depth|indepth|compare|comparison|versus|vs\.?|academic|studies|study|evidence|systematic review|literature review)\b/i;

// Deterministic primary-provider ordering by intent. Wikipedia is
// never in this chain — it is a parallel supplement (or an explicit
// choice), not a general-search replacement.
export function planProviderOrder(query: string): SearchProviderName[] {
  return RESEARCH_SIGNAL.test(query)
    ? ["exa", "tavily", "firecrawl", "serpapi"]
    : ["firecrawl", "tavily", "serpapi", "exa"];
}

const PROVIDER_SEARCH_FNS: Record<SearchProviderName, (query: string, options: ProviderCallOptions) => Promise<ProviderResult[]>> = {
  firecrawl: searchFirecrawl,
  tavily: searchTavily,
  exa: searchExa,
  serpapi: searchSerpApi,
  wikipedia: searchWikipedia,
};

// Canonical key for cross-provider de-duplication: scheme/host case,
// fragment, tracking parameters, and a trailing slash should not
// split the same page into two results.
export function canonicalUrlKey(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    u.hash = "";
    u.protocol = u.protocol.toLowerCase();
    u.hostname = u.hostname.toLowerCase();
    for (const key of [...u.searchParams.keys()]) {
      if (/^(utm_|fbclid$|gclid$|msclkid$)/i.test(key)) u.searchParams.delete(key);
    }
    let s = u.toString();
    if (u.pathname.length > 1 && s.endsWith("/")) s = s.slice(0, -1);
    return s;
  } catch {
    return rawUrl;
  }
}

export async function searchWeb(
  rawQuery: string,
  options: SearchWebOptions = {},
): Promise<WebSearchOutcome> {
  const query = Array.from(rawQuery.trim().replace(/\s+/g, " ")).slice(0, MAX_QUERY_CHARS).join("").trim();
  if (!query) throw new Error("Search query is required");
  if (containsSecretLikeQuery(query)) {
    throw new Error("Refused: query appears to contain credentials or a secret and was not sent to external search providers");
  }
  const maxResults = clampMaxResults(options.maxResults);
  const maxBytes = clampMaxBytes(options.maxBytes);
  const fetchFn: FetchFn = options.fetchFn || (globalThis.fetch as FetchFn);
  const signal = options.signal;
  const overallDeadlineMs = options.overallDeadlineMs && options.overallDeadlineMs > 0
    ? Math.min(options.overallDeadlineMs, HARD_OVERALL_DEADLINE_MS)
    : DEFAULT_OVERALL_DEADLINE_MS;
  const startedAt = Date.now();

  const isConfigured = (name: SearchProviderName) => name === "wikipedia" || resolveProviderKey(name, options) !== undefined;
  const explicit = options.providers && options.providers.length ? options.providers : null;
  const chain = (explicit ?? planProviderOrder(query)).filter((n) => isConfigured(n));
  const wikiInChain = chain.includes("wikipedia");
  const wikiAppropriate = isWikipediaAppropriateQuery(query);
  const supplementWiki = wikiAppropriate && !wikiInChain;

  const attempts: string[] = [];
  let responded = false;
  let keyedResponded = false;

  const runProvider = async (name: SearchProviderName): Promise<ProviderResult[]> => {
    recordProviderAttempt(name);
    const remaining = overallDeadlineMs - (Date.now() - startedAt);
    const requestedTimeout = options.timeoutMs && options.timeoutMs > 0 ? options.timeoutMs : PROVIDER_TIMEOUTS_MS[name];
    const timeoutMs = Math.max(1, Math.min(requestedTimeout, Math.max(remaining, 1)));
    // Resolve the provider key against the caller's options BEFORE
    // injecting fetchFn (injected fetchFn must not hide env keys from
    // the provider's own hermetic resolution), then pass it explicitly.
    const resolvedKey = resolveProviderKey(name, options);
    const keyField = name === "firecrawl" ? "firecrawlApiKey" : name === "tavily" ? "tavilyApiKey" : name === "exa" ? "exaApiKey" : name === "serpapi" ? "serpapiApiKey" : null;
    const providerOptions: ProviderCallOptions = {
      ...options, fetchFn, timeoutMs, maxBytes, signal, maxResults,
      ...(keyField && resolvedKey ? { [keyField]: resolvedKey } : {}),
    };
    try {
      const results = await PROVIDER_SEARCH_FNS[name](query, providerOptions);
      recordProviderSuccess(name);
      responded = true;
      if (name !== "wikipedia") keyedResponded = true;
      return results;
    } catch (error) {
      if (signal?.aborted || (error instanceof ProviderSearchError && error.kind === "aborted")) {
        throw new Error("Web search aborted");
      }
      const perr = error instanceof ProviderSearchError ? error : new ProviderSearchError(name, "unavailable", error instanceof Error ? error.message : String(error));
      recordProviderFailure(name, perr.kind);
      attempts.push(perr.message);
      return [];
    }
  };

  let wikiPromise: Promise<ProviderResult[]> | null = null;
  if (supplementWiki) {
    if (providerCoolingDown("wikipedia")) {
      attempts.push("Wikipedia: skipped (temporarily cooling down)");
    } else {
      wikiPromise = runProvider("wikipedia");
    }
  }

  let primary: ProviderResult[] = [];
  let primaryProvider: SearchProviderName | null = null;
  try {
  for (const name of chain) {
    if (signal?.aborted) throw new Error("Web search aborted");
    if (providerCoolingDown(name)) {
      attempts.push(`${PROVIDER_LABELS[name]}: skipped (cooling down after ${getSearchProviderStats()[name].lastErrorKind ?? "failure"})`);
      continue;
    }
    const results = await runProvider(name);
    if (results.length) {
      primary = results;
      primaryProvider = name;
      break;
    }
  }
  } catch (error) {
    // Never leave the parallel Wikipedia supplement unhandled.
    if (wikiPromise) await wikiPromise.catch(() => []);
    throw error;
  }

  let wikiResults: ProviderResult[] = [];
  if (wikiPromise) {
    wikiResults = await wikiPromise;
  }

  const merged: WebSearchResult[] = [];
  const seen = new Set<string>();
  let wikiContributed = 0;
  const pushAll = (list: ProviderResult[], isWikiSupplement: boolean) => {
    for (const r of list) {
      const key = canonicalUrlKey(r.url);
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(r);
      if (isWikiSupplement) wikiContributed += 1;
      if (merged.length >= maxResults) return;
    }
  };
  pushAll(primary, false);
  if (merged.length < maxResults) pushAll(wikiResults, true);

  if (merged.length === 0) {
    // "Responded empty" (none) only counts when a keyed provider
    // actually answered, or when Wikipedia was the only provider in
    // play. If every configured provider failed, surface the honest
    // unavailable error even if the wiki supplement answered empty.
    if (keyedResponded || (responded && chain.length === 0)) return { query, source: "none", results: [] };
    if (chain.length === 0 && !wikiAppropriate) {
      throw new WebSearchConfigError("Web search is not configured on this server: no search provider API keys are set (FIRECRAWL_API_KEY, TAVILY_API_KEY, EXA_API_KEY, SERPAPI_API_KEY) and Wikipedia is not applicable to this query. Add a free provider key to the server environment (see .env.example).");
    }
    throw new Error(`Web search unavailable right now (${attempts.length ? attempts.join("; ") : "all providers skipped"})`);
  }

  const source: WebSearchOutcome["source"] = primaryProvider && wikiContributed > 0 ? "multi" : (primaryProvider ?? "wikipedia");
  return { query, source, results: merged };
}

// ---------------- scraping (Firecrawl; Wikipedia via MediaWiki API) ----------------

export async function scrapeWebpage(
  rawUrl: string,
  options: ProviderCallOptions = {},
): Promise<WebScrapeOutcome> {
  const url = validateScrapeUrl(rawUrl);
  if (!url) {
    throw new Error(`Invalid or unsafe URL for scraping (only public http(s) URLs without embedded credentials are allowed): ${String(rawUrl).slice(0, 200)}`);
  }
  const host = new URL(url).hostname.toLowerCase();
  if (/(^|\.)wikipedia\.org$/.test(host)) {
    const title = wikipediaTitleFromUrl(url);
    if (title) {
      try {
        const article = await fetchWikipediaArticle(title, options);
        return {
          url: article.url,
          title: article.title,
          description: article.extract.replace(/\s+/g, " ").trim().slice(0, 320),
          markdown: article.extract.slice(0, MAX_SCRAPE_CHARS),
          truncated: article.extract.length > MAX_SCRAPE_CHARS,
          provider: "wikipedia",
          attribution: `Content from Wikipedia (${article.url}), CC BY-SA 4.0`,
        };
      } catch (error) {
        if (options.signal?.aborted || (error instanceof ProviderSearchError && error.kind === "aborted")) throw error;
        // Fall through to the Firecrawl scrape below.
      }
    }
  }
  const apiKey = resolveProviderKey("firecrawl", options);
  if (!apiKey) throw new WebSearchConfigError();
  const payload = await postFirecrawl("/v2/scrape", {
    url,
    formats: ["markdown"],
    onlyMainContent: true,
  }, {
    apiKey,
    fetchFn: options.fetchFn || (globalThis.fetch as FetchFn),
    timeoutMs: options.timeoutMs && options.timeoutMs > 0 ? options.timeoutMs : DEFAULT_SCRAPE_TIMEOUT_MS,
    maxBytes: clampMaxBytes(options.maxBytes),
    signal: options.signal,
    label: "Web scrape",
  });
  const data = (payload.data && typeof payload.data === "object") ? payload.data as Record<string, unknown> : {};
  const metadata = (data.metadata && typeof data.metadata === "object") ? data.metadata as Record<string, unknown> : {};
  const markdown = typeof data.markdown === "string" ? data.markdown : "";
  const sourceUrl = sanitizeHttpUrl(typeof metadata.sourceURL === "string" ? metadata.sourceURL : "") || sanitizeHttpUrl(typeof metadata.url === "string" ? metadata.url : "") || url;
  return {
    url: sourceUrl,
    title: cleanExternalTextForScrape(metadata.title),
    description: cleanExternalTextForScrape(metadata.description),
    markdown: markdown.slice(0, MAX_SCRAPE_CHARS),
    truncated: markdown.length > MAX_SCRAPE_CHARS,
    statusCode: typeof metadata.statusCode === "number" ? metadata.statusCode : undefined,
    provider: "firecrawl",
  };
}

function cleanExternalTextForScrape(value: unknown): string {
  if (typeof value !== "string") return "";
  return stripHtml(value).slice(0, 320);
}
