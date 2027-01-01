// Search providers for the agent orchestrator (see web-search.ts).
//
// Five providers, one architecture — no Brave Search anywhere:
// - Firecrawl: primary general web search, scraping, extraction.
// - Tavily: AI-oriented search/research (1,000 free API credits/mo).
// - Exa: semantic/research search ($10 free credits/mo ≈ 2,500 lite searches).
// - SerpApi: Google SERP discovery (250 free searches/mo — conserved,
//   late in the fallback order).
// - Wikipedia: supplementary encyclopedic knowledge via the official
//   MediaWiki Action API (no key, no quota; descriptive User-Agent).
//
// Every provider returns normalized {title, url, snippet, provider}
// results or throws ProviderSearchError with a classified kind
// (auth / quota / rate_limited / timeout / unavailable / bad_request /
// unreadable / not_configured / aborted) so the orchestrator can fall
// back intelligently without ever fabricating results. Keys are
// server-side env only (FIRECRAWL_API_KEY, TAVILY_API_KEY,
// EXA_API_KEY, SERPAPI_API_KEY), read at call time, never logged.
// Injected fetchFn (tests) never reads the env, keeping tests hermetic.
//
// Usage tracking is in-memory per server instance (requests, monthly
// requests, failures, rate-limit/quota hits, last success, cooldowns).
// Serverless instances are ephemeral, so counters are a best-effort
// guardrail (skip a provider after quota/auth failures), not a
// billing ledger — providers remain the source of truth for quotas.

export type SearchProviderName = "firecrawl" | "tavily" | "exa" | "serpapi" | "wikipedia";

export interface ProviderResult {
  title: string;
  url: string;
  snippet: string;
  provider: SearchProviderName;
  score?: number;
  /** Optional lead image from the source itself (e.g. Wikipedia pageimage). */
  imageUrl?: string;
}

export type ProviderErrorKind =
  | "not_configured" | "auth" | "quota" | "rate_limited"
  | "timeout" | "aborted" | "unavailable" | "bad_request" | "unreadable";

export class ProviderSearchError extends Error {
  readonly provider: SearchProviderName;
  readonly kind: ProviderErrorKind;
  readonly status?: number;
  constructor(provider: SearchProviderName, kind: ProviderErrorKind, message: string, status?: number) {
    super(message);
    this.name = "ProviderSearchError";
    this.provider = provider;
    this.kind = kind;
    this.status = status;
  }
}

export type FetchFn = (url: string, init?: { signal?: AbortSignal; headers?: Record<string, string>; redirect?: string; method?: string; body?: string }) => Promise<Response>;

export interface ProviderCallOptions {
  maxResults?: number;
  fetchFn?: FetchFn;
  timeoutMs?: number;
  maxBytes?: number;
  signal?: AbortSignal;
  /** Alias for the Firecrawl key (back-compat). */
  apiKey?: string;
  firecrawlApiKey?: string;
  tavilyApiKey?: string;
  exaApiKey?: string;
  serpapiApiKey?: string;
}

export const PROVIDER_LABELS: Record<SearchProviderName, string> = {
  firecrawl: "Firecrawl",
  tavily: "Tavily",
  exa: "Exa",
  serpapi: "SerpApi",
  wikipedia: "Wikipedia",
};

export const PROVIDER_ENV_VARS: Partial<Record<SearchProviderName, string>> = {
  firecrawl: "FIRECRAWL_API_KEY",
  tavily: "TAVILY_API_KEY",
  exa: "EXA_API_KEY",
  serpapi: "SERPAPI_API_KEY",
};

export const PROVIDER_TIMEOUTS_MS: Record<SearchProviderName, number> = {
  firecrawl: 25_000,
  tavily: 20_000,
  exa: 20_000,
  serpapi: 15_000,
  wikipedia: 10_000,
};

// Verified on each provider's pricing page at integration time.
export const PROVIDER_FREE_ALLOWANCE: Record<SearchProviderName, string> = {
  firecrawl: "1,000 credits/mo (search 2 per 10 results; scrape 1/page)",
  tavily: "1,000 API credits/mo (basic search = 1 credit)",
  exa: "$10 credits/mo (about 2,500 lite searches)",
  serpapi: "250 searches/mo",
  wikipedia: "no key or quota — fair-use rate limits",
};

const DEFAULT_MAX_RESULTS = 5;
const HARD_MAX_RESULTS = 10;
const DEFAULT_MAX_BYTES = 1_048_576;
const HARD_MAX_BYTES = 5_000_000;

export const WIKIPEDIA_API_URL = "https://en.wikipedia.org/w/api.php";
// Wikimedia policy: a descriptive User-Agent identifying the client
// and a contact URL. No credentials exist for public read searches.
export const WIKIPEDIA_USER_AGENT = "NEXLY-WebSearch/1.0 (https://nexlyai.vercel.app)";

export function clampMaxResults(value: number | undefined): number {
  if (!value || !Number.isFinite(value)) return DEFAULT_MAX_RESULTS;
  return Math.min(HARD_MAX_RESULTS, Math.max(1, Math.floor(value)));
}

export function clampMaxBytes(value: number | undefined): number {
  if (!value || !Number.isFinite(value) || value <= 0) return DEFAULT_MAX_BYTES;
  return Math.min(HARD_MAX_BYTES, Math.floor(value));
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: "\"",
  apos: "'",
  nbsp: " ",
};
export function decodeHtmlEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, (whole, entity: string) => {
    if (entity.startsWith("#x") || entity.startsWith("#X")) {
      const code = parseInt(entity.slice(2), 16);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    if (entity.startsWith("#")) {
      const code = parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? whole;
  });
}
export function stripHtml(html: string): string {
  const withoutBlocks = html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, " ");
  // Strip tags, decode entities, then strip again so entity-encoded
  // tags (&lt;script&gt;) cannot reappear as markup-like text, and
  // drop control characters that have no place in snippets.
  const decoded = decodeHtmlEntities(withoutBlocks.replace(/<[^>]*>/g, " "));
  return decoded
    .replace(/<[^>]*>/g, " ")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
export function sanitizeHttpUrl(rawUrl: string): string | null {
  const cleaned = decodeHtmlEntities(rawUrl.trim());
  if (!cleaned || /[\s\u0000-\u001F\u007F]/.test(cleaned)) return null;
  const candidate = cleaned.startsWith("//") ? `https:${cleaned}` : cleaned;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }
  return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.toString() : null;
}
// Deterministic backstop for the prompt-level "never put secrets in
// search queries" rule: credential-shaped queries are refused before
// any network call. Long random-looking tokens count only with >=3
// character classes and not hex-only (so plain git SHAs still work).
export function containsSecretLikeQuery(query: string): boolean {
  if (/(sk-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY|Bearer\s+\S+|(password|passwd|api[_-]?key|apikey|secret|access[_-]?token)\s*[:=]\s*\S+)/i.test(query)) return true;
  const tokens = query.match(/[A-Za-z0-9_-]{40,}/g) || [];
  return tokens.some((token) => {
    if (/^[0-9a-fA-F]+$/.test(token)) return false;
    const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[_-]/].filter((re) => re.test(token)).length;
    return classes >= 3;
  });
}
export function cleanExternalText(value: unknown, maxChars: number): string {
  if (typeof value !== "string") return "";
  return stripHtml(value).slice(0, maxChars);
}

export function withTimeout(external: AbortSignal | undefined, timeoutMs: number) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
  const onAbort = () => controller.abort();
  if (external?.aborted) controller.abort();
  else external?.addEventListener("abort", onAbort, { once: true });
  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    cleanup: () => { clearTimeout(timer); external?.removeEventListener("abort", onAbort); },
  };
}

export async function readBodyCapped(res: Response, maxBytes: number, label: string): Promise<string> {
  const body = (res as { body?: { getReader?: unknown } | null }).body;
  if (body && typeof body.getReader === "function") {
    const reader = (body as ReadableStream<Uint8Array>).getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error(`${label} response too large`);
      }
      chunks.push(value);
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.byteLength; }
    return new TextDecoder().decode(merged);
  }
  const text = await res.text();
  if (text.length > maxBytes) throw new Error(`${label} response too large`);
  return text;
}
// ---------------- usage tracking / cooldowns ----------------

export interface ProviderStats {
  requests: number;
  monthlyRequests: number;
  failures: number;
  rateLimited: number;
  quotaHits: number;
  lastSuccessAt: number | null;
  lastErrorKind: ProviderErrorKind | null;
  cooldownUntil: number | null;
  authDisabled: boolean;
  monthKey: string;
}

const statsMap = new Map<SearchProviderName, ProviderStats>();

function currentMonthKey(): string {
  const d = new Date();
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

function statsFor(provider: SearchProviderName): ProviderStats {
  let s = statsMap.get(provider);
  const monthKey = currentMonthKey();
  if (!s) {
    s = { requests: 0, monthlyRequests: 0, failures: 0, rateLimited: 0, quotaHits: 0, lastSuccessAt: null, lastErrorKind: null, cooldownUntil: null, authDisabled: false, monthKey };
    statsMap.set(provider, s);
    return s;
  }
  if (s.monthKey !== monthKey) {
    s.monthKey = monthKey;
    s.monthlyRequests = 0;
    s.quotaHits = 0;
  }
  return s;
}

export function recordProviderAttempt(provider: SearchProviderName): void {
  const s = statsFor(provider);
  s.requests += 1;
  s.monthlyRequests += 1;
}

export function recordProviderSuccess(provider: SearchProviderName): void {
  const s = statsFor(provider);
  s.lastSuccessAt = Date.now();
  s.lastErrorKind = null;
  s.cooldownUntil = null;
  s.authDisabled = false;
}

export function recordProviderFailure(provider: SearchProviderName, kind: ProviderErrorKind): void {
  const s = statsFor(provider);
  s.failures += 1;
  s.lastErrorKind = kind;
  if (kind === "rate_limited") {
    s.rateLimited += 1;
    s.cooldownUntil = Date.now() + 60_000;
  } else if (kind === "quota") {
    s.quotaHits += 1;
    // Monthly quota will not refill within the hour; re-check hourly
    // instead of hammering a known-exhausted provider.
    s.cooldownUntil = Date.now() + 3_600_000;
  } else if (kind === "auth") {
    // A bad/missing credential fails every call until redeployed
    // with a fixed key (new instance) — stop wasting attempts.
    s.authDisabled = true;
  }
}

export function providerCoolingDown(provider: SearchProviderName, now = Date.now()): boolean {
  const s = statsFor(provider);
  return s.authDisabled || (s.cooldownUntil !== null && s.cooldownUntil > now);
}

export function getSearchProviderStats(): Record<SearchProviderName, ProviderStats & { coolingDown: boolean; freeAllowance: string }> {
  const now = Date.now();
  const out = {} as Record<SearchProviderName, ProviderStats & { coolingDown: boolean; freeAllowance: string }>;
  (Object.keys(PROVIDER_LABELS) as SearchProviderName[]).forEach((name) => {
    out[name] = { ...statsFor(name), coolingDown: providerCoolingDown(name, now), freeAllowance: PROVIDER_FREE_ALLOWANCE[name] };
  });
  return out;
}

export function resetSearchProviderStats(): void {
  statsMap.clear();
}

// ---------------- key resolution ----------------

export function resolveProviderKey(provider: SearchProviderName, options: ProviderCallOptions): string | undefined {
  if (provider === "wikipedia") return "";
  const envVar = PROVIDER_ENV_VARS[provider];
  const explicit = provider === "firecrawl" ? (options.firecrawlApiKey ?? options.apiKey)
    : provider === "tavily" ? options.tavilyApiKey
    : provider === "exa" ? options.exaApiKey
    : options.serpapiApiKey;
  const key = explicit ?? (options.fetchFn ? undefined : (envVar ? process.env[envVar] : undefined));
  return key && key.trim() ? key.trim() : undefined;
}

function requireProviderKey(provider: SearchProviderName, options: ProviderCallOptions): string {
  const key = resolveProviderKey(provider, options);
  if (!key) {
    throw new ProviderSearchError(provider, "not_configured", `${PROVIDER_LABELS[provider]} is not configured: ${PROVIDER_ENV_VARS[provider]} is not set on the server`);
  }
  return key;
}

// ---------------- shared HTTP helper ----------------

function kindForStatus(status: number): ProviderErrorKind {
  if (status === 401 || status === 403) return "auth";
  if (status === 402) return "quota";
  if (status === 429) return "rate_limited";
  if (status === 408) return "timeout";
  if (status >= 500) return "unavailable";
  return "bad_request";
}

function extractErrorDetail(payload: Record<string, unknown> | null): string {
  if (!payload) return "";
  const candidates: unknown[] = [payload.error, payload.message];
  const detail = payload.detail;
  if (typeof detail === "string") candidates.push(detail);
  else if (detail && typeof detail === "object") candidates.push((detail as Record<string, unknown>).error);
  const errObj = payload.error;
  if (errObj && typeof errObj === "object") candidates.push((errObj as Record<string, unknown>).info);
  for (const c of candidates) {
    if (typeof c === "string" && c.trim()) return stripHtml(c).slice(0, 180);
  }
  return "";
}

function providerStatusMessage(provider: SearchProviderName, kind: ProviderErrorKind, status: number, detail: string): string {
  const label = PROVIDER_LABELS[provider];
  const envVar = PROVIDER_ENV_VARS[provider];
  const d = detail ? `: ${detail}` : "";
  switch (kind) {
    case "auth": return `${label} authentication failed (HTTP ${status})${d}${envVar ? ` — check that ${envVar} is set and valid` : ""}`;
    case "quota": return `${label} insufficient credits (HTTP ${status})${d} — the monthly quota may be exhausted`;
    case "rate_limited": return `${label} rate limited (HTTP ${status})${d} — try again shortly`;
    case "timeout": return `${label} timed out upstream (HTTP ${status})${d}`;
    case "unavailable": return `${label} upstream unavailable (HTTP ${status})${d}`;
    default: return `${label} request rejected (HTTP ${status})${d}`;
  }
}

interface PayloadErrorInfo { kind: ProviderErrorKind; detail: string }

async function requestJson(args: {
  provider: SearchProviderName;
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: unknown;
  timeoutMs: number;
  maxBytes: number;
  signal?: AbortSignal;
  fetchFn: FetchFn;
  classifyPayloadError?: (payload: Record<string, unknown>) => PayloadErrorInfo | null;
}): Promise<Record<string, unknown>> {
  const label = PROVIDER_LABELS[args.provider];
  if (args.signal?.aborted) throw new ProviderSearchError(args.provider, "aborted", `${label} aborted`);
  const tw = withTimeout(args.signal, args.timeoutMs);
  let res: Response;
  let text: string;
  try {
    res = await args.fetchFn(args.url, {
      method: args.method || "GET",
      headers: args.headers,
      body: args.body !== undefined ? JSON.stringify(args.body) : undefined,
      signal: tw.signal,
    });
    text = await readBodyCapped(res, args.maxBytes, label);
  } catch (error) {
    if (args.signal?.aborted) throw new ProviderSearchError(args.provider, "aborted", `${label} aborted`);
    if (tw.timedOut()) throw new ProviderSearchError(args.provider, "timeout", `${label} timed out after ${args.timeoutMs}ms`);
    throw new ProviderSearchError(args.provider, "unavailable", `${label} network error: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    tw.cleanup();
  }
  let parsed: unknown = null;
  try { parsed = JSON.parse(text); } catch { parsed = null; }
  const obj = parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : null;
  const payloadError = obj ? args.classifyPayloadError?.(obj) : null;
  if (res.status >= 400 || payloadError) {
    const kind = res.status >= 400 ? kindForStatus(res.status) : (payloadError?.kind ?? "unavailable");
    const detail = payloadError?.detail || extractErrorDetail(obj);
    throw new ProviderSearchError(args.provider, kind, providerStatusMessage(args.provider, kind, res.status, detail), res.status);
  }
  if (!obj) throw new ProviderSearchError(args.provider, "unreadable", `${label} returned an unreadable response (HTTP ${res.status})`, res.status);
  return obj;
}

function callOptions(options: ProviderCallOptions, provider: SearchProviderName) {
  return {
    fetchFn: options.fetchFn || (globalThis.fetch as FetchFn),
    timeoutMs: options.timeoutMs && options.timeoutMs > 0 ? options.timeoutMs : PROVIDER_TIMEOUTS_MS[provider],
    maxBytes: clampMaxBytes(options.maxBytes),
    signal: options.signal,
  };
}

// ---------------- result collection ----------------

function collectResults(
  items: unknown[],
  provider: SearchProviderName,
  maxResults: number | undefined,
  map: (rec: Record<string, unknown>) => { url: unknown; title: unknown; snippet: unknown; score?: unknown; imageUrl?: unknown } | null,
): ProviderResult[] {
  const limit = clampMaxResults(maxResults);
  const out: ProviderResult[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const mapped = map(item as Record<string, unknown>);
    if (!mapped) continue;
    const url = sanitizeHttpUrl(typeof mapped.url === "string" ? mapped.url : "");
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const imageUrl = typeof mapped.imageUrl === "string" ? sanitizeHttpUrl(mapped.imageUrl) : "";
    out.push({
      title: cleanExternalText(mapped.title, 200) || url,
      url,
      snippet: cleanExternalText(mapped.snippet, 320),
      provider,
      ...(typeof mapped.score === "number" && Number.isFinite(mapped.score) ? { score: mapped.score } : {}),
      ...(imageUrl ? { imageUrl } : {}),
    });
    if (out.length >= limit) break;
  }
  return out;
}

// ---------------- Firecrawl (primary general search) ----------------

export function parseFirecrawlSearchResults(payload: unknown, maxResults = DEFAULT_MAX_RESULTS): ProviderResult[] {
  const root = (payload && typeof payload === "object") ? payload as Record<string, unknown> : {};
  const data = root.data;
  const web = Array.isArray(data) ? data
    : (data && typeof data === "object" && Array.isArray((data as Record<string, unknown>).web)) ? (data as Record<string, unknown>).web as unknown[]
    : [];
  return collectResults(web, "firecrawl", maxResults, (rec) => {
    let snippet: unknown = rec.description;
    if ((typeof snippet !== "string" || !snippet.trim()) && typeof rec.markdown === "string") {
      snippet = rec.markdown.replace(/\s+/g, " ").trim().slice(0, 320);
    }
    return { url: rec.url, title: rec.title, snippet };
  });
}

export async function searchFirecrawl(query: string, options: ProviderCallOptions = {}): Promise<ProviderResult[]> {
  const apiKey = requireProviderKey("firecrawl", options);
  const payload = await requestJson({
    provider: "firecrawl",
    url: "https://api.firecrawl.dev/v2/search",
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: { query, limit: clampMaxResults(options.maxResults), sources: [{ type: "web" }] },
    ...callOptions(options, "firecrawl"),
    classifyPayloadError: (obj) => obj.success === false ? { kind: "unavailable", detail: extractErrorDetail(obj) } : null,
  });
  return parseFirecrawlSearchResults(payload, options.maxResults);
}

// ---------------- Tavily (AI-oriented research) ----------------

export async function searchTavily(query: string, options: ProviderCallOptions = {}): Promise<ProviderResult[]> {
  const apiKey = requireProviderKey("tavily", options);
  const payload = await requestJson({
    provider: "tavily",
    url: "https://api.tavily.com/search",
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: { query, max_results: clampMaxResults(options.maxResults), search_depth: "basic", topic: "general", include_answer: false },
    ...callOptions(options, "tavily"),
  });
  const results = Array.isArray(payload.results) ? payload.results : [];
  return collectResults(results, "tavily", options.maxResults, (rec) => ({ url: rec.url, title: rec.title, snippet: rec.content, score: rec.score }));
}

// ---------------- Exa (semantic/research search) ----------------

export async function searchExa(query: string, options: ProviderCallOptions = {}): Promise<ProviderResult[]> {
  const apiKey = requireProviderKey("exa", options);
  const payload = await requestJson({
    provider: "exa",
    url: "https://api.exa.ai/search",
    method: "POST",
    headers: { "x-api-key": apiKey, "Content-Type": "application/json" },
    body: { query, numResults: clampMaxResults(options.maxResults), type: "auto", contents: { highlights: true } },
    ...callOptions(options, "exa"),
  });
  const results = Array.isArray(payload.results) ? payload.results : [];
  return collectResults(results, "exa", options.maxResults, (rec) => {
    const highlights = Array.isArray(rec.highlights) ? rec.highlights : [];
    const snippet = (typeof highlights[0] === "string" && highlights[0]) ? highlights[0]
      : (typeof rec.summary === "string" && rec.summary) ? rec.summary
      : (typeof rec.text === "string" ? rec.text.slice(0, 400) : "");
    return { url: rec.url, title: rec.title, snippet, score: rec.score };
  });
}

// ---------------- SerpApi (Google SERP discovery) ----------------

export async function searchSerpApi(query: string, options: ProviderCallOptions = {}): Promise<ProviderResult[]> {
  const apiKey = requireProviderKey("serpapi", options);
  const params = new URLSearchParams({ engine: "google", q: query, num: String(clampMaxResults(options.maxResults)), api_key: apiKey });
  const payload = await requestJson({
    provider: "serpapi",
    url: `https://serpapi.com/search.json?${params.toString()}`,
    method: "GET",
    headers: { Accept: "application/json" },
    ...callOptions(options, "serpapi"),
    classifyPayloadError: (obj) => {
      if (typeof obj.error !== "string" || !obj.error.trim()) return null;
      const msg = obj.error;
      if (/invalid api key|unauthori|authentication/i.test(msg)) return { kind: "auth", detail: stripHtml(msg).slice(0, 180) };
      if (/quota|run out|exceeded|no more searches|limit.*reach/i.test(msg)) return { kind: "quota", detail: stripHtml(msg).slice(0, 180) };
      return { kind: "unavailable", detail: stripHtml(msg).slice(0, 180) };
    },
  });
  const results = Array.isArray(payload.organic_results) ? payload.organic_results : [];
  return collectResults(results, "serpapi", options.maxResults, (rec) => ({ url: rec.link || rec.url, title: rec.title, snippet: rec.snippet || rec.description }));
}

// ---------------- Wikipedia (supplementary encyclopedic knowledge) ----------------

const WIKIPEDIA_SKIP_SIGNAL = /\b(price|prices|cost|buy|near me|nearby|weather|forecast|news|latest|today|tonight|ticket|tickets|open now|opening hours|menu|recipe|how to|download|salary)\b/i;

// Wikipedia is an encyclopedic supplement only — never present it as
// general search coverage for transactional/local/current queries.
export function isWikipediaAppropriateQuery(query: string): boolean {
  return !WIKIPEDIA_SKIP_SIGNAL.test(query);
}

function wikipediaPayloadError(obj: Record<string, unknown>): PayloadErrorInfo | null {
  const err = obj.error;
  if (!err || typeof err !== "object") return null;
  const info = (err as Record<string, unknown>).info;
  return { kind: "unavailable", detail: typeof info === "string" ? stripHtml(info).slice(0, 180) : "" };
}

function extractWikipediaPages(payload: unknown): Array<Record<string, unknown>> {
  const root = (payload && typeof payload === "object") ? payload as Record<string, unknown> : {};
  const query = (root.query && typeof root.query === "object") ? root.query as Record<string, unknown> : {};
  const pages = query.pages;
  const list = Array.isArray(pages) ? pages
    : (pages && typeof pages === "object") ? Object.values(pages)
    : [];
  return list
    .filter((p) => p && typeof p === "object")
    .map((p) => p as Record<string, unknown>)
    .sort((a, b) => {
      const ia = typeof a.index === "number" ? a.index : Number.MAX_SAFE_INTEGER;
      const ib = typeof b.index === "number" ? b.index : Number.MAX_SAFE_INTEGER;
      return ia - ib;
    });
}

export function parseWikipediaSearchJson(payload: unknown, maxResults = DEFAULT_MAX_RESULTS): ProviderResult[] {
  return collectResults(extractWikipediaPages(payload), "wikipedia", maxResults, (rec) => {
    const thumb = rec.thumbnail && typeof rec.thumbnail === "object" ? rec.thumbnail as Record<string, unknown> : null;
    const source = typeof thumb?.source === "string" ? thumb.source : "";
    return {
      url: rec.fullurl || rec.url,
      title: rec.title,
      snippet: rec.extract,
      // Page lead image (640px thumbnail via pageimages) — only ever the
      // URL the Wikipedia API itself returned; sanitized again downstream.
      ...(source.startsWith("https://upload.wikimedia.org/") ? { imageUrl: source } : {}),
    };
  });
}

export async function searchWikipedia(query: string, options: ProviderCallOptions = {}): Promise<ProviderResult[]> {
  const params = new URLSearchParams({
    action: "query",
    format: "json",
    formatversion: "2",
    generator: "search",
    gsrsearch: query,
    gsrlimit: String(clampMaxResults(options.maxResults)),
    prop: "extracts|info|pageimages",
    piprop: "thumbnail",
    pithumbsize: "640",
    inprop: "url",
    exintro: "1",
    explaintext: "1",
    exchars: "1000",
  });
  const payload = await requestJson({
    provider: "wikipedia",
    url: `${WIKIPEDIA_API_URL}?${params.toString()}`,
    method: "GET",
    headers: { Accept: "application/json", "User-Agent": WIKIPEDIA_USER_AGENT },
    ...callOptions(options, "wikipedia"),
    classifyPayloadError: wikipediaPayloadError,
  });
  return parseWikipediaSearchJson(payload, options.maxResults);
}

export function wikipediaTitleFromUrl(rawUrl: string): string | null {
  let parsed: URL;
  try { parsed = new URL(rawUrl); } catch { return null; }
  if (!/(^|\.)wikipedia\.org$/.test(parsed.hostname.toLowerCase())) return null;
  const match = parsed.pathname.match(/\/wiki\/([^/]+)/);
  if (!match?.[1]) return null;
  try {
    return decodeURIComponent(match[1]).replace(/_/g, " ").trim() || null;
  } catch {
    return null;
  }
}

export async function fetchWikipediaArticle(
  title: string,
  options: ProviderCallOptions = {},
): Promise<{ title: string; url: string; extract: string }> {
  const params = new URLSearchParams({
    action: "query",
    format: "json",
    formatversion: "2",
    prop: "extracts|info|pageimages",
    piprop: "thumbnail",
    pithumbsize: "640",
    inprop: "url",
    explaintext: "1",
    exlimit: "1",
    titles: title,
  });
  const payload = await requestJson({
    provider: "wikipedia",
    url: `${WIKIPEDIA_API_URL}?${params.toString()}`,
    method: "GET",
    headers: { Accept: "application/json", "User-Agent": WIKIPEDIA_USER_AGENT },
    ...callOptions(options, "wikipedia"),
    classifyPayloadError: wikipediaPayloadError,
  });
  const page = extractWikipediaPages(payload)[0];
  const extract = typeof page?.extract === "string" ? page.extract : "";
  if (!page || !extract.trim()) {
    throw new ProviderSearchError("wikipedia", "unavailable", `Wikipedia article not found or empty: ${title}`);
  }
  const url = sanitizeHttpUrl(typeof page.fullurl === "string" ? page.fullurl : "")
    || `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`;
  return { title: cleanExternalText(page.title, 200) || title, url, extract };
}
