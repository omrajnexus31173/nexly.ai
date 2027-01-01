// Public-web search for the agent (no API key, no paid service).
//
// Primary source: DuckDuckGo Lite HTML (lite.duckduckgo.com) — plain
// result links + snippets, scraped server-side and parsed defensively.
// Fallback: DuckDuckGo Instant Answer API (api.duckduckgo.com), which
// often returns a clean abstract (e.g. Wikipedia) for entity queries
// like a person's name. If both fail the caller gets an honest error;
// if both return nothing the caller gets an empty result set — the
// model must never invent sources either way.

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
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

type FetchFn = (url: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<Response>;

function clampMaxResults(value: number | undefined): number {
  if (!value || !Number.isFinite(value)) return DEFAULT_MAX_RESULTS;
  return Math.min(HARD_MAX_RESULTS, Math.max(1, Math.floor(value)));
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
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
    }
    if (entity.startsWith("#")) {
      const code = parseInt(entity.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? whole;
  });
}

export function stripHtml(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
}

// DuckDuckGo result links redirect through //duckduckgo.com/l/?uddg=<real URL>.
export function decodeDuckDuckGoUrl(href: string): string {
  const cleaned = decodeHtmlEntities(href.trim());
  try {
    const full = cleaned.startsWith("//") ? `https:${cleaned}` : cleaned;
    const parsed = new URL(full);
    return parsed.searchParams.get("uddg") || parsed.toString();
  } catch {
    return cleaned;
  }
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
    if (!title || !/^https?:\/\//i.test(url) || seen.has(url)) continue;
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

async function fetchWithTimeout(fetchFn: FetchFn, url: string, timeoutMs: number, accept: string): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchFn(url, { signal: controller.signal, headers: { "User-Agent": USER_AGENT, Accept: accept } });
  } finally {
    clearTimeout(timer);
  }
}

export async function searchWeb(
  rawQuery: string,
  options: { maxResults?: number; fetchFn?: FetchFn; timeoutMs?: number } = {},
): Promise<WebSearchOutcome> {
  const query = rawQuery.trim().replace(/\s+/g, " ");
  if (!query) throw new Error("Search query is required");
  const maxResults = clampMaxResults(options.maxResults);
  const fetchFn: FetchFn = options.fetchFn || (globalThis.fetch as FetchFn);
  const timeoutMs = options.timeoutMs && options.timeoutMs > 0 ? options.timeoutMs : DEFAULT_TIMEOUT_MS;
  const errors: string[] = [];

  try {
    const response = await fetchWithTimeout(
      fetchFn,
      `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(query)}`,
      timeoutMs,
      "text/html",
    );
    if (!response.ok) throw new Error(`DuckDuckGo Lite returned HTTP ${response.status}`);
    const results = parseDuckDuckGoLiteHtml(await response.text(), maxResults);
    if (results.length) return { query, source: "duckduckgo-lite", results };
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error));
  }

  try {
    const response = await fetchWithTimeout(
      fetchFn,
      `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`,
      timeoutMs,
      "application/json",
    );
    if (!response.ok) throw new Error(`DuckDuckGo Instant Answer returned HTTP ${response.status}`);
    const results = parseInstantAnswer(await response.json(), maxResults);
    if (results.length) return { query, source: "duckduckgo-instant-answer", results };
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error));
  }

  if (errors.length === 2) throw new Error(`Web search is unavailable right now (${errors.join("; ")})`);
  return { query, source: "none", results: [] };
}
