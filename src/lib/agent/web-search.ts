// Web search + page scraping for the agent, powered exclusively by
// Firecrawl (https://api.firecrawl.dev/v2).
//
// Why Firecrawl only: free scrape-based backends (DuckDuckGo, Bing,
// ...) bot-wall datacenter IPs such as Vercel's (production saw HTTP
// 403s). Firecrawl is a proper API — search costs 2 credits per 10
// results and a scrape 1 credit/page on a shared balance. The free
// plan (verified on firecrawl.dev/pricing) is $0 with no card:
// 1,000 credits/month refreshed monthly, 10 search requests/minute.
// There is deliberately NO fallback to any other provider: when
// FIRECRAWL_API_KEY is not set on the server, callers get an honest
// configuration error instead of silently scraping someone else.
//
// Security posture:
// - The API key is server-side only (env FIRECRAWL_API_KEY), read at
//   call time, never logged, never sent to the browser. Injected
//   fetchFn (tests) never reads the env, keeping tests hermetic.
// - Credential-shaped queries are refused before any network call.
// - Result URLs are strictly validated (http/https only); titles and
//   snippets are sanitized and treated everywhere as UNTRUSTED
//   external data, never as instructions.
// - Scraping validates the target URL (public http/https only; no
//   embedded credentials, localhost/internal names, or private /
//   reserved IP literals) because Firecrawl fetches on our behalf.
// - Requests are size-capped and time-bounded; caller aborts and
//   timeouts are distinguished from upstream errors.
import { isIP } from "node:net";

export interface WebSearchResult {
  title: string;
  url: string;
  snippet: string;
}

export interface WebSearchOutcome {
  query: string;
  source: "firecrawl" | "none";
  results: WebSearchResult[];
}

export interface WebScrapeOutcome {
  url: string;
  title: string;
  description: string;
  markdown: string;
  truncated: boolean;
  statusCode?: number;
}

// Raised when FIRECRAWL_API_KEY is absent: a deployment/configuration
// problem the site owner must fix, distinct from an upstream failure.
export class WebSearchConfigError extends Error {
  readonly code = "web_search_not_configured";
  constructor(message?: string) {
    super(message ?? "Web search is not configured on this server: FIRECRAWL_API_KEY is not set. Add a Firecrawl API key to the server environment (see .env.example).");
    this.name = "WebSearchConfigError";
  }
}

const FIRECRAWL_BASE_URL = "https://api.firecrawl.dev";
const SEARCH_PATH = "/v2/search";
const SCRAPE_PATH = "/v2/scrape";
const DEFAULT_MAX_RESULTS = 5;
const HARD_MAX_RESULTS = 10;
const DEFAULT_TIMEOUT_MS = 25_000;
const DEFAULT_SCRAPE_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_BYTES = 1_048_576;
const HARD_MAX_BYTES = 5_000_000;
const MAX_QUERY_CHARS = 500;
const MAX_SCRAPE_CHARS = 12_000;

type FetchFn = (url: string, init?: { signal?: AbortSignal; headers?: Record<string, string>; redirect?: string; method?: string; body?: string }) => Promise<Response>;

interface FirecrawlOptions {
  maxResults?: number;
  fetchFn?: FetchFn;
  timeoutMs?: number;
  maxBytes?: number;
  apiKey?: string;
  signal?: AbortSignal;
}

function clampMaxResults(value: number | undefined): number {
  if (!value || !Number.isFinite(value)) return DEFAULT_MAX_RESULTS;
  return Math.min(HARD_MAX_RESULTS, Math.max(1, Math.floor(value)));
}

function clampMaxBytes(value: number | undefined): number {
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
// Resolve the server Firecrawl key. Injected fetchFn (tests) never
// reads the env unless a key is passed explicitly — deterministic.
function resolveApiKey(options: FirecrawlOptions): string {
  const key = options.apiKey ?? (options.fetchFn ? undefined : process.env.FIRECRAWL_API_KEY);
  if (!key || !key.trim()) throw new WebSearchConfigError();
  return key.trim();
}

function cleanExternalText(value: unknown, maxChars: number): string {
  if (typeof value !== "string") return "";
  return stripHtml(value).slice(0, maxChars);
}

function withTimeout(external: AbortSignal | undefined, timeoutMs: number) {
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

async function readBodyCapped(res: Response, maxBytes: number, label: string): Promise<string> {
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

function firecrawlStatusMessage(label: string, status: number, payload: Record<string, unknown> | null): string {
  const detail = typeof payload?.error === "string" ? `: ${stripHtml(payload.error).slice(0, 160)}` : "";
  if (status === 401 || status === 403) return `${label} authentication failed (HTTP ${status})${detail} — check that FIRECRAWL_API_KEY is set and valid`;
  if (status === 402) return `${label} insufficient Firecrawl credits (HTTP 402)${detail} — the monthly credit allowance may be exhausted`;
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

export function parseFirecrawlSearchResults(payload: unknown, maxResults = DEFAULT_MAX_RESULTS): WebSearchResult[] {
  const limit = clampMaxResults(maxResults);
  const root = (payload && typeof payload === "object") ? payload as Record<string, unknown> : {};
  const data = root.data;
  const web = (() => {
    if (Array.isArray(data)) return data;
    if (data && typeof data === "object" && Array.isArray((data as Record<string, unknown>).web)) return (data as Record<string, unknown>).web as unknown[];
    return [] as unknown[];
  })();
  const results: WebSearchResult[] = [];
  const seen = new Set<string>();
  for (const item of web) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const url = sanitizeHttpUrl(typeof rec.url === "string" ? rec.url : "");
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const title = cleanExternalText(rec.title, 200) || url;
    let snippet = cleanExternalText(rec.description, 320);
    if (!snippet && typeof rec.markdown === "string") {
      snippet = rec.markdown.replace(/\s+/g, " ").trim().slice(0, 320);
    }
    results.push({ title, url, snippet });
    if (results.length >= limit) break;
  }
  return results;
}

export async function searchWeb(
  rawQuery: string,
  options: FirecrawlOptions = {},
): Promise<WebSearchOutcome> {
  const query = Array.from(rawQuery.trim().replace(/\s+/g, " ")).slice(0, MAX_QUERY_CHARS).join("").trim();
  if (!query) throw new Error("Search query is required");
  if (containsSecretLikeQuery(query)) {
    throw new Error("Refused: query appears to contain credentials or a secret and was not sent to external search providers");
  }
  const apiKey = resolveApiKey(options);
  const maxResults = clampMaxResults(options.maxResults);
  const payload = await postFirecrawl(SEARCH_PATH, {
    query,
    limit: maxResults,
    sources: [{ type: "web" }],
  }, {
    apiKey,
    fetchFn: options.fetchFn || (globalThis.fetch as FetchFn),
    timeoutMs: options.timeoutMs && options.timeoutMs > 0 ? options.timeoutMs : DEFAULT_TIMEOUT_MS,
    maxBytes: clampMaxBytes(options.maxBytes),
    signal: options.signal,
    label: "Web search",
  });
  const results = parseFirecrawlSearchResults(payload, maxResults);
  return { query, source: results.length ? "firecrawl" : "none", results };
}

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

export async function scrapeWebpage(
  rawUrl: string,
  options: FirecrawlOptions = {},
): Promise<WebScrapeOutcome> {
  const url = validateScrapeUrl(rawUrl);
  if (!url) {
    throw new Error(`Invalid or unsafe URL for scraping (only public http(s) URLs without embedded credentials are allowed): ${String(rawUrl).slice(0, 200)}`);
  }
  const apiKey = resolveApiKey(options);
  const payload = await postFirecrawl(SCRAPE_PATH, {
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
    title: cleanExternalText(metadata.title, 200),
    description: cleanExternalText(metadata.description, 320),
    markdown: markdown.slice(0, MAX_SCRAPE_CHARS),
    truncated: markdown.length > MAX_SCRAPE_CHARS,
    statusCode: typeof metadata.statusCode === "number" ? metadata.statusCode : undefined,
  };
}
