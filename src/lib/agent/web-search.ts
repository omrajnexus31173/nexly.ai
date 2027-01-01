// Public-web search for the agent (no API key, no paid service).
//
// Primary source: DuckDuckGo Lite HTML (lite.duckduckgo.com) — plain
// result links + snippets, scraped server-side and parsed defensively.
// Fallback: DuckDuckGo Instant Answer API (api.duckduckgo.com), which
// often returns a clean abstract (e.g. Wikipedia) for entity queries
// like a person's name. If both fail the caller gets an honest error;
// if both return nothing the caller gets an empty result set — the
// model must never invent sources either way.
//
// Hardening (final-review findings): the timeout spans the full body
// read, responses are size-capped (Instant Answer payloads can be
// large), result URLs are strictly validated (http/https only, DDG
// redirects unwrapped), HTML is sanitized before use, and titles/
// snippets are treated everywhere as UNTRUSTED external data.
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

export interface WebSearchResult {
  title: string;
  url: string;
  snippet: string;
}

export interface WebSearchOutcome {
  query: string;
  source: "brave" | "duckduckgo-lite" | "duckduckgo-instant-answer" | "bing" | "yahoo" | "mojeek" | "wikipedia" | "none";
  results: WebSearchResult[];
}

const DEFAULT_MAX_RESULTS = 5;
const HARD_MAX_RESULTS = 10;
const DEFAULT_TIMEOUT_MS = 8_000;
const DEFAULT_MAX_BYTES = 1_048_576;
const HARD_MAX_BYTES = 5_000_000;
const MAX_QUERY_CHARS = 500;
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
// Descriptive UA for JSON APIs (DuckDuckGo Instant Answer, Wikipedia,
// Brave): browser-spoofed UAs from datacenter IPs are exactly what
// bot walls flag with HTTP 403 — which is what production hit.
const APP_USER_AGENT = "NEXLY-WebSearch/1.0 (https://nexlyai.vercel.app)";
const OVERALL_DEADLINE_MS = 25_000;

type FetchFn = (url: string, init?: { signal?: AbortSignal; headers?: Record<string, string>; redirect?: string }) => Promise<Response>;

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

// DuckDuckGo result links redirect through //duckduckgo.com/l/?uddg=<real URL>.
// Unwraps up to 3 redirects and strictly validates the final URL:
// http/https only, no whitespace/control characters, parseable.
export function decodeDuckDuckGoUrl(href: string): string | null {
  let current = decodeHtmlEntities(href.trim());
  if (!current || /[\s\u0000-\u001F\u007F]/.test(current)) return null;
  for (let hop = 0; hop < 3; hop += 1) {
    let candidate = current;
    if (candidate.startsWith("//")) candidate = `https:${candidate}`;
    else if (candidate.startsWith("/")) candidate = `https://duckduckgo.com${candidate}`;
    let parsed: URL;
    try {
      parsed = new URL(candidate);
    } catch {
      return null;
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    const isDuckDuckGo = /(^|\.)duckduckgo\.com$/.test(parsed.hostname);
    const redirectTarget = isDuckDuckGo ? parsed.searchParams.get("uddg") : null;
    if (!redirectTarget) return parsed.toString();
    current = redirectTarget;
    if (/[\s\u0000-\u001F\u007F]/.test(current)) return null;
  }
  return null;
}

export function parseDuckDuckGoLiteHtml(html: string, maxResults = DEFAULT_MAX_RESULTS): WebSearchResult[] {
  const limit = clampMaxResults(maxResults);
  const snippets = [...html.matchAll(/<td[^>]*class=["'][^"']*result-snippet[^"']*["'][^>]*>([\s\S]*?)<\/td>/gi)].map((m) =>
    stripHtml(m[1]).slice(0, 320),
  );
  const results: WebSearchResult[] = [];
  const seen = new Set<string>();
  let linkIndex = 0;
  for (const match of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const attrs = match[1];
    if (!/class=["'][^"']*result-link/.test(attrs)) continue;
    const snippet = snippets[linkIndex] || "";
    linkIndex += 1;
    const hrefMatch = attrs.match(/href=["']([^"']+)["']/i);
    if (!hrefMatch) continue;
    const url = decodeDuckDuckGoUrl(hrefMatch[1]);
    const title = stripHtml(match[2]).slice(0, 200);
    if (!url || !title || seen.has(url)) continue;
    seen.add(url);
    results.push({ title, url, snippet });
    if (results.length >= limit) break;
  }
  return results;
}

function parseInstantAnswer(payload: unknown, maxResults: number): WebSearchResult[] {
  if (!payload || typeof payload !== "object") return [];
  const data = payload as Record<string, unknown>;
  const results: WebSearchResult[] = [];
  const push = (title: unknown, url: unknown, snippet: unknown) => {
    const cleanUrl = typeof url === "string" ? url.trim() : "";
    const cleanTitle = typeof title === "string" ? stripHtml(title).slice(0, 200) : "";
    if (!cleanTitle || !/^https?:\/\//i.test(cleanUrl) || results.some((r) => r.url === cleanUrl)) return;
    results.push({ title: cleanTitle, url: cleanUrl, snippet: typeof snippet === "string" ? stripHtml(snippet).slice(0, 320) : "" });
  };
  push(data.Heading, data.AbstractURL, data.AbstractText);
  push(data.Definition, data.DefinitionURL, data.Definition);
  const topics = Array.isArray(data.RelatedTopics) ? data.RelatedTopics : [];
  for (const topic of topics) {
    if (results.length >= clampMaxResults(maxResults)) break;
    if (topic && typeof topic === "object" && "Text" in topic) {
      const t = topic as Record<string, unknown>;
      push(typeof t.Text === "string" ? t.Text.split(" - ")[0] : t.Text, t.FirstURL, t.Text);
    }
  }
  return results.slice(0, clampMaxResults(maxResults));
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

function parseHeadingLinkResults(html: string, maxResults: number, skipHostSuffixes: string[]): WebSearchResult[] {
  const limit = clampMaxResults(maxResults);
  const results: WebSearchResult[] = [];
  const seen = new Set<string>();
  for (const match of html.matchAll(/<h[23][^>]*>\s*<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const hrefMatch = match[1].match(/href=["']([^"']+)["']/i);
    if (!hrefMatch) continue;
    const url = sanitizeHttpUrl(hrefMatch[1]);
    if (!url) continue;
    let host = "";
    try { host = new URL(url).hostname; } catch { continue; }
    if (skipHostSuffixes.some((suffix) => host === suffix || host.endsWith(`.${suffix}`))) continue;
    const title = stripHtml(match[2]).slice(0, 200);
    if (!title || seen.has(url)) continue;
    const start = (match.index ?? 0) + match[0].length;
    const snippetMatch = html.slice(start, start + 4000).match(/<p[^>]*>([\s\S]*?)<\/p>/i);
    seen.add(url);
    results.push({ title, url, snippet: snippetMatch ? stripHtml(snippetMatch[1]).slice(0, 320) : "" });
    if (results.length >= limit) break;
  }
  return results;
}

export function parseMojeekHtml(html: string, maxResults = DEFAULT_MAX_RESULTS): WebSearchResult[] {
  return parseHeadingLinkResults(html, maxResults, ["mojeek.com"]);
}

export function parseYahooHtml(html: string, maxResults = DEFAULT_MAX_RESULTS): WebSearchResult[] {
  return parseHeadingLinkResults(html, maxResults, ["yahoo.com"]);
}

function resolveBingUrl(href: string): string | null {
  const direct = sanitizeHttpUrl(href);
  if (!direct) return null;
  try {
    const parsed = new URL(direct);
    if (/(^|\.)bing\.com$/.test(parsed.hostname) && parsed.pathname.startsWith("/ck/a")) {
      const encoded = parsed.searchParams.get("u");
      if (encoded) {
        const normalized = encoded.replace(/^a1/, "").replace(/ /g, "+").replace(/-/g, "+").replace(/_/g, "/");
        const decoded = Buffer.from(normalized, "base64").toString("utf8");
        return sanitizeHttpUrl(decoded) || direct;
      }
    }
    return direct;
  } catch {
    return direct;
  }
}

export function parseBingHtml(html: string, maxResults = DEFAULT_MAX_RESULTS): WebSearchResult[] {
  const limit = clampMaxResults(maxResults);
  const results: WebSearchResult[] = [];
  const seen = new Set<string>();
  for (const block of html.matchAll(/<li[^>]*class=["'][^"']*\bb_algo\b[^"']*["'][^>]*>([\s\S]*?)<\/li>/gi)) {
    if (results.length >= limit) break;
    const inner = block[1];
    const anchor = inner.match(/<h2[^>]*>\s*<a\b([^>]*)>([\s\S]*?)<\/a>/i);
    if (!anchor) continue;
    const hrefMatch = anchor[1].match(/href=["']([^"']+)["']/i);
    if (!hrefMatch) continue;
    const url = resolveBingUrl(hrefMatch[1]);
    const title = stripHtml(anchor[2]).slice(0, 200);
    if (!url || !title || seen.has(url)) continue;
    const snippet = inner.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
    seen.add(url);
    results.push({ title, url, snippet: snippet ? stripHtml(snippet[1]).slice(0, 320) : "" });
  }
  if (!results.length) {
    for (const result of parseHeadingLinkResults(html, limit, ["bing.com"])) {
      if (!results.some((r) => r.url === result.url)) results.push(result);
      if (results.length >= limit) break;
    }
  }
  return results;
}

export function parseWikipediaSearchJson(payload: unknown, maxResults = DEFAULT_MAX_RESULTS): WebSearchResult[] {
  if (!payload || typeof payload !== "object") return [];
  const query = (payload as Record<string, unknown>).query as Record<string, unknown> | undefined;
  const rawPages = query?.pages;
  const pages: Array<Record<string, unknown>> = Array.isArray(rawPages)
    ? (rawPages as Array<Record<string, unknown>>)
    : rawPages && typeof rawPages === "object"
      ? Object.values(rawPages as Record<string, Record<string, unknown>>)
      : [];
  const sorted = [...pages].sort((a, b) => {
    const ai = typeof a.index === "number" ? a.index : 999;
    const bi = typeof b.index === "number" ? b.index : 999;
    return ai - bi;
  });
  const results: WebSearchResult[] = [];
  for (const page of sorted) {
    if (results.length >= clampMaxResults(maxResults)) break;
    const title = typeof page.title === "string" ? stripHtml(page.title).slice(0, 200) : "";
    if (!title) continue;
    const url = (typeof page.fullurl === "string" ? sanitizeHttpUrl(page.fullurl) : null)
      ?? `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`;
    if (results.some((r) => r.url === url)) continue;
    results.push({ title, url, snippet: typeof page.extract === "string" ? stripHtml(page.extract).slice(0, 320) : "" });
  }
  return results;
}

export function parseBraveSearchJson(payload: unknown, maxResults = DEFAULT_MAX_RESULTS): WebSearchResult[] {
  if (!payload || typeof payload !== "object") return [];
  const web = (payload as Record<string, unknown>).web as Record<string, unknown> | undefined;
  const raw = Array.isArray(web?.results) ? (web.results as Array<Record<string, unknown>>) : [];
  const results: WebSearchResult[] = [];
  for (const item of raw) {
    if (results.length >= clampMaxResults(maxResults)) break;
    const url = typeof item.url === "string" ? sanitizeHttpUrl(item.url) : null;
    const title = typeof item.title === "string" ? stripHtml(item.title).slice(0, 200) : "";
    if (!url || !title || results.some((r) => r.url === url)) continue;
    results.push({ title, url, snippet: typeof item.description === "string" ? stripHtml(item.description).slice(0, 320) : "" });
  }
  return results;
}

const BOT_CHALLENGE_TITLE_SIGNAL = /are you a robot|verify you are human|human verification|security check|unusual traffic|just a moment/i;
const BOT_CHALLENGE_HEAD_SIGNAL = /anomaly-modal|anomalyChallenge|bots use duckduckgo|please solve the challenge|cf-chl|challenge-platform|are you a robot/i;

// A 200 bot-challenge/CAPTCHA page must never be parsed as search
// results. Detection is scoped to the &lt;title&gt; and the page head so
// legitimate results merely mentioning e.g. "captcha" still parse.
export function isBotChallengeHtml(html: string): boolean {
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "";
  if (BOT_CHALLENGE_TITLE_SIGNAL.test(title)) return true;
  return BOT_CHALLENGE_HEAD_SIGNAL.test(html.slice(0, 4000));
}

function assertNotBotChallenge(html: string): void {
  if (isBotChallengeHtml(html)) throw new Error("returned HTTP 200 bot-challenge/CAPTCHA page");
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

const WIKIPEDIA_SKIP_SIGNAL = /\b(price|prices|cost|buy|near me|nearby|weather|forecast|news|latest|today|tonight|ticket|tickets|open now|opening hours|menu|recipe|how to|download|salary)\b/i;

// Wikipedia is an encyclopedic fallback only — never present it as
// general search coverage for transactional/local/current queries.
export function isWikipediaAppropriateQuery(query: string): boolean {
  return !WIKIPEDIA_SKIP_SIGNAL.test(query);
}

// Redirect targets must stay on the known search-provider hosts.
// This is the SSRF guard: a compromised/misbehaving endpoint cannot
// redirect the server fetch to private/local/metadata addresses
// (169.254.169.254, localhost, internal services) — those Locations
// are rejected without ever being requested.
const REDIRECT_ALLOWED_HOST_SUFFIXES = ["duckduckgo.com", "bing.com", "yahoo.com", "mojeek.com", "wikipedia.org", "brave.com"];

function isAllowedProviderHost(hostname: string): boolean {
  return REDIRECT_ALLOWED_HOST_SUFFIXES.some((suffix) => hostname === suffix || hostname.endsWith(`.${suffix}`));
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
async function assertHostResolvesToPublicIps(hostname: string, resolveHostIps: (hostname: string) => Promise<string[]>, timeoutMs: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let addresses: string[];
  try {
    addresses = await Promise.race([
      resolveHostIps(hostname),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`DNS resolution timed out for ${hostname}`)), timeoutMs);
      }),
    ]);
  } catch (error) {
    throw new Error(`Disallowed DNS resolution failure for ${hostname}: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    if (timer) clearTimeout(timer);
  }
  if (!addresses.length) {
    throw new Error(`Disallowed empty DNS resolution for ${hostname}`);
  }
  if (addresses.some((ip) => isPrivateOrReservedIp(ip))) {
    throw new Error(`Disallowed private/reserved IP resolution for ${hostname}`);
  }
}

async function defaultResolveHostIps(hostname: string): Promise<string[]> {
  const records = await lookup(hostname, { all: true, verbatim: true });
  return records.map((record) => record.address);
}

// Fetches a response and reads its body under BOTH the timeout and a
// byte cap. The timer stays armed until the body is fully consumed,
// so a slow-trickle response cannot outlive the deadline. Redirects
// are followed manually (max 3 hops) with host allowlisting above.
async function fetchCappedText(
  fetchFn: FetchFn,
  url: string,
  timeoutMs: number,
  accept: string,
  maxBytes: number,
  userAgent?: string,
  extraHeaders?: Record<string, string>,
  externalSignal?: AbortSignal,
  resolveHostIps?: (hostname: string) => Promise<string[]>,
): Promise<string> {
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  if (externalSignal) externalSignal.addEventListener("abort", onExternalAbort, { once: true });
  const fetchStartedAt = Date.now();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    if (externalSignal?.aborted) throw new Error("aborted");
    let currentUrl = url;
    for (let hop = 0; hop <= 3; hop += 1) {
      // Every request (initial and each redirect hop) must target an
      // allowlisted provider host over https, and — when a resolver
      // is configured — must not resolve to private/reserved IPs.
      let requestHost = "";
      try {
        const parsedRequest = new URL(currentUrl);
        requestHost = parsedRequest.hostname;
        if (parsedRequest.protocol !== "https:" || !isAllowedProviderHost(requestHost)) {
          throw new Error(`Disallowed request host ${requestHost}`);
        }
      } catch (error) {
        if (error instanceof Error && error.message.startsWith("Disallowed request host")) throw error;
        throw new Error("Invalid request URL");
      }
      if (resolveHostIps) {
        await assertHostResolvesToPublicIps(requestHost, resolveHostIps, Math.max(1, timeoutMs - (Date.now() - fetchStartedAt)));
      }
      const response = await fetchFn(currentUrl, {
        signal: controller.signal,
        headers: { "User-Agent": userAgent || USER_AGENT, Accept: accept, ...(extraHeaders || {}) },
        redirect: "manual",
      });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers?.get?.("location");
        await response.body?.cancel().catch(() => undefined);
        if (!location) throw new Error(`returned HTTP ${response.status}`);
        if (hop === 3) throw new Error("Too many redirects");
        let next: URL;
        try {
          next = new URL(location, currentUrl);
        } catch {
          throw new Error("Invalid redirect location");
        }
        const hostAllowed = isAllowedProviderHost(next.hostname);
        if (next.protocol !== "https:" || !hostAllowed) throw new Error(`Disallowed redirect to ${next.hostname}`);
        currentUrl = next.toString();
        continue;
      }
      if (!response.ok) throw new Error(`returned HTTP ${response.status}`);
      const declared = Number(response.headers?.get?.("content-length") || "");
      if (Number.isFinite(declared) && declared > maxBytes) {
        throw new Error(`Response exceeded size limit (${maxBytes} bytes)`);
      }
      if (!response.body) {
        const text = await response.text();
        if (new TextEncoder().encode(text).byteLength > maxBytes) {
          throw new Error(`Response exceeded size limit (${maxBytes} bytes)`);
        }
        return text;
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let total = 0;
      let out = "";
      for (;;) {
        if (controller.signal.aborted) throw new Error(`Timed out after ${timeoutMs}ms`);
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          total += value.byteLength;
          if (total > maxBytes) {
            await reader.cancel().catch(() => undefined);
            throw new Error(`Response exceeded size limit (${maxBytes} bytes)`);
          }
          out += decoder.decode(value, { stream: true });
        }
      }
      out += decoder.decode();
      return out;
    }
    throw new Error("Too many redirects");
  } catch (error) {
    if (externalSignal?.aborted) throw new Error("aborted");
    if (controller.signal.aborted) throw new Error(`Timed out after ${timeoutMs}ms`);
    throw error;
  } finally {
    clearTimeout(timer);
    if (externalSignal) externalSignal.removeEventListener("abort", onExternalAbort);
  }
}

export async function searchWeb(
  rawQuery: string,
  options: { maxResults?: number; fetchFn?: FetchFn; timeoutMs?: number; maxBytes?: number; braveApiKey?: string; signal?: AbortSignal; overallDeadlineMs?: number; resolveHostIps?: (hostname: string) => Promise<string[]> } = {},
): Promise<WebSearchOutcome> {
  const query = Array.from(rawQuery.trim().replace(/\s+/g, " ")).slice(0, MAX_QUERY_CHARS).join("").trim();
  if (!query) throw new Error("Search query is required");
  if (containsSecretLikeQuery(query)) {
    throw new Error("Refused: query appears to contain credentials or a secret and was not sent to external search providers");
  }
  const maxResults = clampMaxResults(options.maxResults);
  const maxBytes = clampMaxBytes(options.maxBytes);
  const fetchFn: FetchFn = options.fetchFn || (globalThis.fetch as FetchFn);
  const perAttemptTimeout = options.timeoutMs && options.timeoutMs > 0 ? options.timeoutMs : 6_000;
  const overallDeadlineMs = options.overallDeadlineMs && options.overallDeadlineMs > 0
    ? Math.min(options.overallDeadlineMs, OVERALL_DEADLINE_MS)
    : OVERALL_DEADLINE_MS;
  // Optional: a free-tier Brave key in the server env (never required,
  // never committed). Skipped entirely when unset. Injected fetchFn
  // (tests) never reads the env, keeping tests deterministic.
  const braveApiKey = options.braveApiKey ?? (options.fetchFn ? undefined : process.env.BRAVE_SEARCH_API_KEY);
  // DNS-resolution SSRF check uses the real resolver only on the
  // production fetch path; injected fetchFn tests stay offline
  // unless they inject their own resolver.
  const hostResolver = options.resolveHostIps ?? (options.fetchFn ? undefined : defaultResolveHostIps);
  const errors: string[] = [];
  let responded = 0;
  const startedAt = Date.now();
  const signal = options.signal;

  interface Attempt {
    source: WebSearchOutcome["source"];
    label: string;
    run: (timeoutMs: number) => Promise<WebSearchResult[]>;
  }
  const htmlAttempt = (label: string, url: string, parse: (html: string) => WebSearchResult[]): Attempt => ({
    source: label === "DuckDuckGo Lite" ? "duckduckgo-lite" : label === "Bing" ? "bing" : label === "Yahoo" ? "yahoo" : "mojeek",
    label,
    run: async (timeoutMs) => {
      const text = await fetchCappedText(fetchFn, url, timeoutMs, "text/html", maxBytes, undefined, undefined, signal, hostResolver);
      assertNotBotChallenge(text);
      return parse(text);
    },
  });
  const jsonAttempt = (source: Attempt["source"], label: string, url: string, parse: (payload: unknown) => WebSearchResult[], userAgent: string, extraHeaders?: Record<string, string>): Attempt => ({
    source,
    label,
    run: async (timeoutMs) => {
      const text = await fetchCappedText(fetchFn, url, timeoutMs, "application/json", maxBytes, userAgent, extraHeaders, signal, hostResolver);
      assertNotBotChallenge(text);
      return parse(JSON.parse(text));
    },
  });

  const attempts: Attempt[] = [];
  if (braveApiKey) {
    attempts.push(jsonAttempt(
      "brave",
      "Brave Search",
      `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${maxResults}`,
      (payload) => parseBraveSearchJson(payload, maxResults),
      APP_USER_AGENT,
      { "X-Subscription-Token": braveApiKey },
    ));
  }
  attempts.push(
    htmlAttempt("DuckDuckGo Lite", `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(query)}`, (html) => parseDuckDuckGoLiteHtml(html, maxResults)),
    jsonAttempt(
      "duckduckgo-instant-answer",
      "DuckDuckGo Instant Answer",
      `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`,
      (payload) => parseInstantAnswer(payload, maxResults),
      APP_USER_AGENT,
    ),
    htmlAttempt("Bing", `https://www.bing.com/search?q=${encodeURIComponent(query)}`, (html) => parseBingHtml(html, maxResults)),
    htmlAttempt("Yahoo", `https://search.yahoo.com/search?p=${encodeURIComponent(query)}`, (html) => parseYahooHtml(html, maxResults)),
    htmlAttempt("Mojeek", `https://www.mojeek.com/search?q=${encodeURIComponent(query)}`, (html) => parseMojeekHtml(html, maxResults)),
  );
  if (isWikipediaAppropriateQuery(query)) {
    attempts.push(jsonAttempt(
      "wikipedia",
      "Wikipedia",
      `https://en.wikipedia.org/w/api.php?${new URLSearchParams({
        action: "query",
        format: "json",
        formatversion: "2",
        generator: "search",
        gsrsearch: query,
        gsrlimit: String(maxResults),
        prop: "extracts|info",
        inprop: "url",
        exintro: "1",
        explaintext: "1",
      }).toString()}`,
      (payload) => parseWikipediaSearchJson(payload, maxResults),
      APP_USER_AGENT,
    ));
  }

  for (const attempt of attempts) {
    if (signal?.aborted) throw new Error("Web search aborted");
    const remaining = overallDeadlineMs - (Date.now() - startedAt);
    if (remaining <= 0) break;
    try {
      const results = await attempt.run(Math.min(perAttemptTimeout, remaining));
      responded += 1;
      if (results.length) return { query, source: attempt.source, results };
    } catch (error) {
      if (signal?.aborted) throw new Error("Web search aborted");
      errors.push(`${attempt.label} ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  if (!responded) throw new Error(`Web search is unavailable right now (${errors.join("; ")})`);
  return { query, source: "none", results: [] };
}
