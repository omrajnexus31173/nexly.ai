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
export interface WebSearchResult {
  title: string;
  url: string;
  snippet: string;
}

export interface WebSearchOutcome {
  query: string;
  source: "duckduckgo-lite" | "duckduckgo-instant-answer" | "none";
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

type FetchFn = (url: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<Response>;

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

// Fetches a response and reads its body under BOTH the timeout and a
// byte cap. The timer stays armed until the body is fully consumed,
// so a slow-trickle response cannot outlive the deadline.
async function fetchCappedText(
  fetchFn: FetchFn,
  url: string,
  timeoutMs: number,
  accept: string,
  maxBytes: number,
): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchFn(url, {
      signal: controller.signal,
      headers: { "User-Agent": USER_AGENT, Accept: accept },
    });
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
  } catch (error) {
    if (controller.signal.aborted) throw new Error(`Timed out after ${timeoutMs}ms`);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export async function searchWeb(
  rawQuery: string,
  options: { maxResults?: number; fetchFn?: FetchFn; timeoutMs?: number; maxBytes?: number } = {},
): Promise<WebSearchOutcome> {
  const query = Array.from(rawQuery.trim().replace(/\s+/g, " ")).slice(0, MAX_QUERY_CHARS).join("").trim();
  if (!query) throw new Error("Search query is required");
  const maxResults = clampMaxResults(options.maxResults);
  const maxBytes = clampMaxBytes(options.maxBytes);
  const fetchFn: FetchFn = options.fetchFn || (globalThis.fetch as FetchFn);
  const timeoutMs = options.timeoutMs && options.timeoutMs > 0 ? options.timeoutMs : DEFAULT_TIMEOUT_MS;
  const errors: string[] = [];

  try {
    const html = await fetchCappedText(
      fetchFn,
      `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(query)}`,
      timeoutMs,
      "text/html",
      maxBytes,
    );
    const results = parseDuckDuckGoLiteHtml(html, maxResults);
    if (results.length) return { query, source: "duckduckgo-lite", results };
  } catch (error) {
    errors.push(`DuckDuckGo Lite ${error instanceof Error ? error.message : String(error)}`);
  }

  try {
    const text = await fetchCappedText(
      fetchFn,
      `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`,
      timeoutMs,
      "application/json",
      maxBytes,
    );
    const results = parseInstantAnswer(JSON.parse(text), maxResults);
    if (results.length) return { query, source: "duckduckgo-instant-answer", results };
  } catch (error) {
    errors.push(`DuckDuckGo Instant Answer ${error instanceof Error ? error.message : String(error)}`);
  }

  if (errors.length === 2) throw new Error(`Web search is unavailable right now (${errors.join("; ")})`);
  return { query, source: "none", results: [] };
}
