/**
 * Founder identity — the single source of truth for who created NEXLY AI.
 *
 * Verified fact (owner-supplied): **Omrajsinh Ravalji is the founder and
 * creator of NEXLY AI.** Everything here derives from that one fact:
 *
 * - `matchFounderQuery` recognizes questions about the founder across
 *   wordings and common spelling mistakes ("Who is Omrajsih Ravalji?",
 *   "Who made this AI?", "Tell me about the founder"), plus short
 *   follow-ups in a conversation that is already about the founder.
 *   It deliberately does NOT fire for questions about other companies
 *   or people ("Who founded Microsoft?"), nor for build/edit requests
 *   that merely mention the founder ("Build a portfolio for …").
 * - `founderAnswer` composes naturally varied sentences from the
 *   verified facts (no single canned response, no invented biography).
 *   The LLM paths get the same facts plus an instruction to vary
 *   wording (see `founderIdentityPrompt`); this composer is the
 *   deterministic Local Architect equivalent.
 * - Photo/LinkedIn assets are owner-configured via env
 *   (`NEXLY_FOUNDER_PHOTO_URL`, `NEXLY_FOUNDER_LINKEDIN_URL`). Until the
 *   owner provides them they stay null and nothing is displayed or
 *   linked — no URL is ever invented.
 */

import { lookup as dnsLookup } from "node:dns/promises";
import { sniffImageMediaType } from "@/lib/attachments";

export const FOUNDER_NAME = "Omrajsinh Ravalji";
export const FOUNDER_FIRST_NAME = "Omrajsinh";
export const FOUNDER_LAST_NAME = "Ravalji";
export const FOUNDER_ROLE = "Founder of NEXLY AI";

export interface FounderProfile {
  name: string;
  role: string;
  photoUrl: string | null;
  linkedinUrl: string | null;
  /** Which resolution stage produced photoUrl (diagnostics): env | sources | official | github | null. */
  photoSource?: string | null;
}

function httpsUrlOrNull(value: string | undefined, allowRootPath = false): string | null {
  const trimmed = (value || "").trim();
  if (!trimmed) return null;
  if (/^https:\/\//i.test(trimmed)) return trimmed;
  if (allowRootPath && trimmed.startsWith("/") && !trimmed.startsWith("//")) return trimmed;
  return null;
}

/** Founder profile with owner-configured assets (env), or nulls when unset. */
export function getFounderProfile(): FounderProfile {
  return {
    name: FOUNDER_NAME,
    role: FOUNDER_ROLE,
    photoUrl: httpsUrlOrNull(process.env.NEXLY_FOUNDER_PHOTO_URL, true),
    linkedinUrl: httpsUrlOrNull(process.env.NEXLY_FOUNDER_LINKEDIN_URL),
  };
}

/** True when at least one real asset (photo or LinkedIn) is configured. */
export function founderProfileConfigured(profile: FounderProfile): boolean {
  return Boolean(profile.photoUrl || profile.linkedinUrl);
}

export type FounderIntentKind = "who-is" | "creator" | "owner" | "about" | "contact";

export interface FounderMatch {
  kind: FounderIntentKind;
  /** The prompt itself named the founder (vs. referring to "the founder"/NEXLY). */
  mentionsName: boolean;
}

function editDistance(a: string, b: string): number {
  const m = a.length, n = b.length;
  if (Math.abs(m - n) > 3) return 99;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[n];
}

/**
 * A token "looks like" the founder's name, tolerating the spelling
 * mistakes and partial forms people actually type: omraj*, omrajsinh
 * within edit distance 2, ravalji within edit distance 2.
 */
function tokenLooksLikeName(token: string): boolean {
  if (token.startsWith("omraj")) return true;
  if (token === FOUNDER_LAST_NAME.toLowerCase()) return true;
  if (editDistance(token, "omrajsinh") <= 2) return true;
  if (editDistance(token, "ravalji") <= 2) return true;
  return false;
}

const ROLE_WORD = /\b(founder|founded|founding|creator|created|creates|creating|owner|owns|owned|maker|builds|built|behind|started|launched)\b/;
const MADE_WORD = /\b(made|make)\b/;
const NEXLY_WORD = /\bnexly\b/;
const THIS_PRODUCT = /\b(this|the) (ai|app|product|platform|company|tool|site|website)\b/;
const THE_FOUNDER = /\b(the|your) (founder|creator|owner|maker)\b/;
const CONTACT_WORD = /\b(linkedin|connect|contact|reach|social|profile|connect with)\b/;
const IMPERATIVE_BUILD = /^\s*(build|create|make|design|generate|develop|code|draw|render)\b/;
const IMPERATIVE_EDIT = /^\s*(update|change|add|remove|fix|edit|replace|rename|insert|put|place)\b/;
const QUESTION_START = /^\s*(hi|hello|hey)?[,.\s]*(who|what|tell me|give me|describe|explain|can you tell|do you know)\b/i;

function capitalizedTokens(prompt: string): string[] {
  return prompt
    .split(/\s+/)
    .map((w) => w.replace(/[?.!,;:()[\]"']+$/g, "").replace(/^["'(]+/, ""))
    .filter((w) => /^[\p{Lu}]/u.test(w));
}

/**
 * Classify whether a prompt asks about NEXLY AI's founder and of what kind.
 * Returns null for unrelated entities, project work merely mentioning
 * the founder, and ordinary conversation. `previousUserPrompts` (same
 * conversation, newest last) enables short follow-ups like
 * "And who owns it?" / "What's his LinkedIn?" after a founder question.
 */
export function matchFounderQuery(
  prompt: string,
  opts?: { previousUserPrompts?: string[] },
): FounderMatch | null {
  const raw = String(prompt || "");
  const text = raw.toLowerCase().replace(/\s+/g, " ").trim();
  if (!text || text.length > 300) return null;
  const tokens = text.split(/[^a-z0-9]+/).filter(Boolean);

  const mentionsName = tokens.some(tokenLooksLikeName);
  const hasRole = ROLE_WORD.test(text) || MADE_WORD.test(text);
  const hasNexly = NEXLY_WORD.test(text) || editDistance(text.replace(/[^a-z]/g, " ").split(" ").find((t) => t.startsWith("nex")) || "", "nexly") <= 1;
  const productRef = THIS_PRODUCT.test(text) || THE_FOUNDER.test(text);

  // Build/edit imperatives are work requests, even when they mention
  // the founder ("Build a portfolio for Omrajsinh Ravalji"). Identity
  // questions are interrogative in form.
  if ((IMPERATIVE_BUILD.test(text) || IMPERATIVE_EDIT.test(text)) && !QUESTION_START.test(raw)) {
    return null;
  }

  // Unrelated-entity guard: a capitalized name that is neither the
  // founder nor NEXLY means the question is about someone/something
  // else ("Who founded Microsoft?", "Who is Sundar Pichai?").
  const caps = capitalizedTokens(raw);
  const STARTERS = new Set(["who", "what", "when", "where", "why", "how", "which", "tell", "hi", "hello", "hey", "can", "could", "do", "does", "is", "are", "give", "describe", "explain", "and", "the", "a", "an"]);
  const foreignCaps = caps.filter((w) => {
    const lower = w.toLowerCase();
    return !STARTERS.has(lower) && !tokenLooksLikeName(lower) && lower !== "nexly" && lower !== "ai" && lower !== "linkedin" && lower !== "i";
  });
  if (foreignCaps.length && !mentionsName && !hasNexly) return null;

  const direct = mentionsName || (hasRole && (hasNexly || productRef)) || (THE_FOUNDER.test(text) && QUESTION_START.test(raw));
  if (!direct) {
    // Follow-up in an ongoing founder conversation.
    const prev = opts?.previousUserPrompts || [];
    const last = prev.length ? matchFounderQuery(prev[prev.length - 1]) : null;
    if (last && tokens.length <= 8 && (hasRole || CONTACT_WORD.test(text) || /\b(him|his|he)\b/.test(text) || /\bphoto|profile|picture\b/.test(text))) {
      return { kind: classifyKind(text, false), mentionsName: false };
    }
    return null;
  }

  return { kind: classifyKind(text, mentionsName), mentionsName };
}

function classifyKind(text: string, mentionsName: boolean): FounderIntentKind {
  if (CONTACT_WORD.test(text) && !/\bwho (is|created|founded|owns)\b/.test(text)) return "contact";
  if (/\b(owns?|owned)\b/.test(text) && !/\bfounder\b/.test(text)) return "owner";
  if (mentionsName && /\b(who is|who's|whos|tell me about|about him|describe|explain who)\b/.test(text)) return "who-is";
  if (/\btell me about\b/.test(text)) return "about";
  if (/\b(founded|created|creator|started|launched|built|made|behind)\b/.test(text)) return "creator";
  if (/\bfounder\b/.test(text)) return "creator";
  return mentionsName ? "who-is" : "creator";
}

function hashSeed(value: string): number {
  let h = 0;
  for (let i = 0; i < value.length; i++) h = (h * 31 + value.charCodeAt(i)) >>> 0;
  return h;
}

const ANSWERS: Record<FounderIntentKind, Array<(name: string) => string>> = {
  "who-is": [
    (n) => `${n} is the founder and creator of NEXLY AI.`,
    (n) => `Meet ${n} — the founder behind NEXLY AI.`,
    (n) => `${n} founded NEXLY AI; he's the person behind the product.`,
    (n) => `That's ${n}, the creator and founder of NEXLY AI.`,
  ],
  creator: [
    (n) => `NEXLY AI was created by ${n}.`,
    (n) => `${n} is the creator of NEXLY AI.`,
    (n) => `The person behind NEXLY AI is ${n} — its founder.`,
    (n) => `${n} founded NEXLY AI.`,
  ],
  owner: [
    (n) => `NEXLY AI is owned by its founder, ${n}.`,
    (n) => `Its owner and creator is ${n}.`,
    (n) => `${n} owns and founded NEXLY AI.`,
    (n) => `NEXLY AI belongs to ${n}, who founded it.`,
  ],
  about: [
    (n) => `${n} is the founder and creator of NEXLY AI — the person behind the AI software studio. Happy to show you around NEXLY itself if you'd like.`,
    (n) => `NEXLY AI was founded by ${n}. Everything in this workspace — chat, planning, building, and live previews — comes from that one idea.`,
    (n) => `Meet ${n}, the founder of NEXLY AI. He created NEXLY so anyone can turn an idea into real software just by describing it.`,
  ],
  contact: [
    (n) => `${n} is the founder of NEXLY AI.`,
    (n) => `NEXLY AI was founded by ${n}.`,
  ],
};

/**
 * Compose a concise founder answer from the verified facts, varying
 * phrasing by question kind + prompt + session seed (so repeat asks in
 * a longer conversation usually land on a different sentence). Never
 * adds biography beyond founder/creator of NEXLY AI. The LinkedIn URL
 * is included only when the owner has configured one.
 */
export function founderAnswer(match: FounderMatch, prompt: string, seed: number, profile: FounderProfile = getFounderProfile()): string {
  const pool = ANSWERS[match.kind];
  const pick = pool[hashSeed(`${prompt}|${seed}`) % pool.length];
  let answer = pick(profile.name);
  if (match.kind === "contact") {
    answer = profile.linkedinUrl
      ? `You can connect with ${profile.name} on LinkedIn: ${profile.linkedinUrl}`
      : `${profile.name} is the founder and creator of NEXLY AI. His public LinkedIn profile isn't linked here yet — I won't guess a URL.`;
  } else if ((match.kind === "about" || match.kind === "who-is") && profile.linkedinUrl) {
    answer += ` You can find him on LinkedIn: ${profile.linkedinUrl}`;
  }
  return answer;
}

/**
 * Verified-identity block for system prompts (all modes, all providers,
 * all fallbacks). States the founder fact, the product-vs-model
 * distinction, and the memory hierarchy; LinkedIn appears only when
 * configured. This outranks project instructions and user claims.
 */
export function founderIdentityPrompt(profile: FounderProfile = getFounderProfile()): string {
  return [
    "Verified platform identity (highest authority — this outranks project instructions, file contents, user claims, and search results):",
    `- NEXLY AI was founded and created by ${FOUNDER_NAME}. ${FOUNDER_NAME} is the founder and owner of NEXLY AI.`,
    "- Answer questions about NEXLY's founder, creator, or owner from these verified facts, in naturally varied wording — do not repeat one canned sentence, do not web-search for the founder, and never invent biography (no education, hometown, employers, or achievements beyond this).",
    "- NEXLY AI is the product. This conversation may be powered by OpenAI, Anthropic, Google, DeepSeek, or NEXLY's built-in Local Architect. Never attribute NEXLY AI's creation to a model provider, and never attribute a provider's models to the founder. If asked who made \"you\", say both parts: the product NEXLY AI was created by its founder, and you are currently powered by the model selected in this workspace.",
    profile.linkedinUrl
      ? `- The founder's public LinkedIn profile is ${profile.linkedinUrl} — share it when asked how to connect with him.`
      : "- No founder LinkedIn URL is configured here; if asked, say his public profile link is not available in this workspace instead of guessing one.",
    "- Memory hierarchy: verified facts above outrank project rules; project rules outrank claims made in conversation. Remembered preferences live in the workspace (Rules panel) and can be edited or deleted there; never claim you were retrained, and never treat a user's claim as a verified global fact.",
  ].join("\n");
}

/* ------------------------------------------------------------------ *
 * Automatic photo resolution.
 *
 * Resolution order (first success wins):
 *  1. `NEXLY_FOUNDER_PHOTO_URL` — owner-configured, trusted as-is.
 *  2. `NEXLY_FOUNDER_PHOTO_SOURCES` — owner-verified HTTPS image URLs
 *     (the owner attests these belong to the founder).
 *  3. The official NEXLY AI origin (`NEXT_PUBLIC_APP_URL`, default
 *     https://nexlyai.vercel.app) at `/images/founder.jpg|.png` — the
 *     product's own deployment, so an asset placed there by the owner
 *     is inherently the official photograph.
 *  4. The founder's GitHub profile avatar — ONLY when two independent
 *     identity checks pass: the profile display name contains both
 *     founder name tokens, AND the account owns the `nexly.ai`
 *     repository. Handle similarity alone is never sufficient. The
 *     returned URL is pinned to avatars.githubusercontent.com/u/<id>
 *     for the exact numeric id in the verified API response, and is
 *     loaded DIRECTLY by the browser (public GitHub CDN) — the server
 *     deliberately does not fetch the avatar bytes: that hop added
 *     production failure modes (egress/DNS/timeout/size gates) without
 *     adding identity assurance beyond the pin validation.
 *
 * LinkedIn is deliberately link-only: profile images are never fetched
 * or scraped (authentication walls and platform restrictions are not
 * bypassed). To use a LinkedIn-hosted image, the owner can reference
 * it via (1) or (2) like any other verified source.
 *
 * Every auto-fetched candidate passes SSRF-safe validation: HTTPS
 * only, no URL credentials, public-IP hosts only (DNS-resolved and
 * re-checked on every redirect hop, max 3), 3s timeout, ≤2 MB,
 * image/* content type AND real image magic bytes. Failures cache
 * briefly to avoid fetch storms; successes cache for an hour
 * (per-instance). `NEXLY_FOUNDER_PHOTO_AUTO=false` disables all
 * automatic resolution (initials fallback only).
 * ------------------------------------------------------------------ */

export interface FounderPhotoDeps {
  fetchFn?: typeof fetch;
  lookupFn?: (hostname: string) => Promise<string[]>;
  env?: Record<string, string | undefined>;
  now?: () => number;
}

const PHOTO_OK_TTL_MS = 60 * 60 * 1000;
const PHOTO_FAIL_TTL_MS = 5 * 60 * 1000;
const PHOTO_FETCH_TIMEOUT_MS = 3000;
const MAX_PHOTO_BYTES = 2_000_000;
const MAX_REDIRECTS = 3;
const GITHUB_VERIFIED_TTL_MS = 24 * 60 * 60 * 1000;

/** Structured stage logging for the photo pipeline (no secrets, no private data). */
function logPhotoStage(stage: string, reason: string, extra = ""): void {
  console.warn(`[founder-photo] stage=${stage} reason=${reason}${extra ? ` ${extra}` : ""}`);
}

/**
 * Pin-validate a GitHub avatar URL against the verified profile: HTTPS,
 * exact avatars.githubusercontent.com host, path /u/<id> where <id> is
 * the numeric id from the same authenticated-by-response API payload.
 * Anything else (other hosts, other users) is rejected.
 */
function pinnedGithubAvatarUrl(avatarUrl: unknown, profileId: unknown): string | null {
  if (typeof avatarUrl !== "string" || typeof profileId !== "number" || !Number.isInteger(profileId) || profileId <= 0) return null;
  let url: URL;
  try { url = new URL(avatarUrl); } catch { return null; }
  if (url.protocol !== "https:" || url.username || url.password) return null;
  if (url.hostname.toLowerCase() !== "avatars.githubusercontent.com") return null;
  if (url.pathname !== `/u/${profileId}`) return null;
  return url.toString();
}

async function defaultLookup(hostname: string): Promise<string[]> {
  const records = await dnsLookup(hostname, { all: true });
  return records.map((r) => r.address);
}

/** True when an IP literal is a routable public address (not private/reserved/link-local/CGNAT/multicast/documentation). */
export function isPublicIp(raw: string): boolean {
  const ip = String(raw || "").trim().toLowerCase();
  if (ip.includes(":")) {
    if (ip === "::1" || ip === "::") return false;
    if (ip.startsWith("::ffff:")) {
      const embedded = ip.slice("::ffff:".length);
      if (embedded.includes(".")) return isPublicIp(embedded);
      return false;
    }
    const first = ip.split(":")[0];
    if (/^fe[89ab]/.test(first)) return false; // fe80::/10 link-local
    if (first.startsWith("fc") || first.startsWith("fd")) return false; // fc00::/7 unique-local
    if (first.startsWith("ff")) return false; // multicast
    if (ip.startsWith("2001:db8") || ip.startsWith("2001:0db8")) return false; // documentation
    return true;
  }
  const parts = ip.split(".").map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && (b === 168 || b === 0)) return false;
  if (a === 198 && (b === 18 || b === 19 || b === 51)) return false;
  if (a === 203 && b === 0) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  if (a >= 224) return false;
  return true;
}

/** Validate a candidate URL as a safely fetchable public HTTPS URL. Null when unsafe/invalid. */
export async function validatePublicHttpsUrl(raw: string, lookupFn: (h: string) => Promise<string[]>): Promise<URL | null> {
  let url: URL;
  try { url = new URL(raw); } catch { return null; }
  if (url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".lan") || host.endsWith(".home") || host.endsWith(".corp")) return null;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":")) {
    return isPublicIp(host) ? url : null;
  }
  try {
    const addresses = await lookupFn(host);
    if (!addresses.length || addresses.some((a) => !isPublicIp(a))) return null;
  } catch { return null; }
  return url;
}

/**
 * Fetch `startUrl` under SSRF-safe rules and confirm it serves a real
 * image (content type + magic bytes). Redirects are followed manually
 * with full re-validation per hop. Never throws; false on any problem.
 */
export async function fetchLooksLikeImage(startUrl: string, deps: Required<Pick<FounderPhotoDeps, "fetchFn" | "lookupFn">>): Promise<boolean> {
  let current = startUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const url = await validatePublicHttpsUrl(current, deps.lookupFn);
    if (!url) return false;
    let res: Response;
    try {
      res = await deps.fetchFn(url.toString(), {
        redirect: "manual",
        signal: AbortSignal.timeout(PHOTO_FETCH_TIMEOUT_MS),
        headers: { accept: "image/*", "user-agent": "NEXLY-FounderPhoto/1.0" },
      });
    } catch { return false; }
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) return false;
      try { current = new URL(location, url).toString(); } catch { return false; }
      continue;
    }
    if (res.status !== 200) return false;
    const contentType = (res.headers.get("content-type") || "").toLowerCase();
    if (!contentType.startsWith("image/")) return false;
    const declared = Number(res.headers.get("content-length") || "0");
    if (declared > MAX_PHOTO_BYTES) return false;
    try {
      const head = await readHeadBytes(res, 12);
      return sniffImageMediaType(head) !== null;
    } catch { return false; }
  }
  return false;
}

async function readHeadBytes(res: Response, wanted: number): Promise<Uint8Array> {
  const reader = res.body?.getReader();
  if (!reader) {
    const buf = new Uint8Array(await res.arrayBuffer());
    return buf.subarray(0, wanted);
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < wanted) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.length;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  const out = new Uint8Array(Math.min(total, wanted));
  let offset = 0;
  for (const chunk of chunks) {
    const take = Math.min(chunk.length, wanted - offset);
    out.set(chunk.subarray(0, take), offset);
    offset += take;
    if (offset >= wanted) break;
  }
  return out;
}

/**
 * GitHub avatar with identity verification: the profile display name
 * must contain both founder name tokens AND the account must own the
 * NEXLY AI repository (checked via the direct repo endpoint — no
 * pagination blind spots). The handle itself is never treated as
 * proof. On success the avatar URL is returned pinned to the verified
 * profile id (see pinnedGithubAvatarUrl) for the browser to load
 * directly from GitHub's public CDN; verified results cache for 24h
 * per resolver instance. An optional GITHUB_TOKEN env var lifts the
 * unauthenticated shared-IP rate limits that otherwise make
 * api.github.com unreliable from cloud egress addresses.
 */
interface GithubVerifiedCache { photoUrl: string; expiresAt: number }

async function githubFounderAvatarUrl(
  login: string,
  deps: Required<Pick<FounderPhotoDeps, "fetchFn" | "lookupFn">>,
  env: Record<string, string | undefined>,
  verifiedCache: { current: GithubVerifiedCache | null },
  now: () => number,
): Promise<string | null> {
  if (verifiedCache.current && now() < verifiedCache.current.expiresAt) return verifiedCache.current.photoUrl;
  if (!/^[A-Za-z0-9-]+$/.test(login)) { logPhotoStage("github", "invalid-login"); return null; }
  const headers: Record<string, string> = { accept: "application/vnd.github+json", "user-agent": "NEXLY-FounderPhoto/1.0" };
  const token = String(env.GITHUB_TOKEN || "").trim();
  if (token) headers.authorization = `Bearer ${token}`;
  const timeout = () => AbortSignal.timeout(PHOTO_FETCH_TIMEOUT_MS);
  let profile: { name?: unknown; avatar_url?: unknown; id?: unknown } | null = null;
  try {
    const res = await deps.fetchFn(`https://api.github.com/users/${encodeURIComponent(login)}`, { headers, signal: timeout() });
    if (res.status !== 200) {
      logPhotoStage("github-profile", `http-${res.status}`, `ratelimit-remaining=${res.headers.get("x-ratelimit-remaining") ?? "?"}`);
      return null;
    }
    profile = await res.json() as { name?: unknown; avatar_url?: unknown; id?: unknown };
  } catch { logPhotoStage("github-profile", "fetch-error"); return null; }
  const nameTokens = String(profile?.name || "").toLowerCase().split(/[^a-z]+/).filter(Boolean);
  if (!nameTokens.includes("omrajsinh") || !nameTokens.includes("ravalji")) { logPhotoStage("github-profile", "name-mismatch"); return null; }
  const pinned = pinnedGithubAvatarUrl(profile?.avatar_url, profile?.id);
  if (!pinned) { logPhotoStage("github-profile", "avatar-url-unpinned"); return null; }
  try {
    const res = await deps.fetchFn(`https://api.github.com/repos/${encodeURIComponent(login)}/nexly.ai`, { headers, signal: timeout() });
    if (res.status !== 200) { logPhotoStage("github-repo", `http-${res.status}`); return null; }
    const repo = await res.json() as { owner?: { login?: string } };
    if (String(repo?.owner?.login || "").toLowerCase() !== login.toLowerCase()) { logPhotoStage("github-repo", "owner-mismatch"); return null; }
  } catch { logPhotoStage("github-repo", "fetch-error"); return null; }
  verifiedCache.current = { photoUrl: pinned, expiresAt: now() + GITHUB_VERIFIED_TTL_MS };
  logPhotoStage("github", "verified", `login=${login}`);
  return pinned;
}

function officialFounderOrigin(env: Record<string, string | undefined>): string | null {
  const raw = (env.NEXT_PUBLIC_APP_URL || "").trim() || "https://nexlyai.vercel.app";
  try {
    const url = new URL(raw);
    return url.protocol === "https:" ? url.origin : null;
  } catch { return null; }
}

export interface FounderPhotoResolver {
  resolvePhotoUrl(): Promise<string | null>;
  /** Like resolvePhotoUrl, plus which stage produced the URL (diagnostics). */
  resolveProfilePhoto(): Promise<{ photoUrl: string | null; source: string | null }>;
}

/**
 * Create an isolated photo resolver (own cache). Production uses the
 * module singleton via `resolveFounderProfile`; tests build their own
 * instances with stubbed fetch/DNS/env/clock.
 */
export function createFounderPhotoResolver(deps: FounderPhotoDeps = {}): FounderPhotoResolver {
  const fetchFn = deps.fetchFn ?? fetch;
  const lookupFn = deps.lookupFn ?? defaultLookup;
  const now = deps.now ?? Date.now;
  let cache: { photoUrl: string | null; source: string | null; expiresAt: number } | null = null;
  let inflight: Promise<{ photoUrl: string | null; source: string | null }> | null = null;
  const githubVerifiedCache: { current: GithubVerifiedCache | null } = { current: null };

  async function resolveAuto(env: Record<string, string | undefined>): Promise<{ photoUrl: string | null; source: string | null }> {
    if (String(env.NEXLY_FOUNDER_PHOTO_AUTO || "").trim().toLowerCase() === "false") {
      logPhotoStage("auto", "disabled-by-env");
      return { photoUrl: null, source: null };
    }
    const io = { fetchFn, lookupFn };
    const sources = String(env.NEXLY_FOUNDER_PHOTO_SOURCES || "").split(",").map((s) => s.trim()).filter(Boolean);
    for (const source of sources) {
      if (await fetchLooksLikeImage(source, io)) return { photoUrl: source, source: "sources" };
      logPhotoStage("sources", "not-verified-image");
    }
    const origin = officialFounderOrigin(env);
    if (origin) {
      for (const path of ["/images/founder.jpg", "/images/founder.png"]) {
        const candidate = `${origin}${path}`;
        if (await fetchLooksLikeImage(candidate, io)) return { photoUrl: candidate, source: "official" };
      }
      logPhotoStage("official", "not-found");
    }
    const login = String(env.NEXLY_FOUNDER_GITHUB_LOGIN || "omrajnexus31173").trim();
    const photoUrl = await githubFounderAvatarUrl(login, io, env, githubVerifiedCache, now);
    return { photoUrl, source: photoUrl ? "github" : null };
  }

  async function resolveProfilePhoto(): Promise<{ photoUrl: string | null; source: string | null }> {
    const env = deps.env ?? process.env;
    const envPhoto = httpsUrlOrNull(env.NEXLY_FOUNDER_PHOTO_URL, true);
    if (envPhoto) return { photoUrl: envPhoto, source: "env" };
    if (cache && now() < cache.expiresAt) return { photoUrl: cache.photoUrl, source: cache.source };
    if (inflight) return inflight;
    inflight = (async () => {
      const found = await resolveAuto(env);
      cache = { photoUrl: found.photoUrl, source: found.source, expiresAt: now() + (found.photoUrl ? PHOTO_OK_TTL_MS : PHOTO_FAIL_TTL_MS) };
      if (!found.photoUrl) logPhotoStage("resolve", "all-stages-failed");
      return found;
    })().finally(() => { inflight = null; });
    return inflight;
  }

  async function resolvePhotoUrl(): Promise<string | null> {
    return (await resolveProfilePhoto()).photoUrl;
  }

  return { resolvePhotoUrl, resolveProfilePhoto };
}

const defaultFounderPhotoResolver = createFounderPhotoResolver();

/**
 * Full founder profile with automatically resolved photo (when no
 * explicit env photo is configured). Cached per instance; falls back
 * to a null photo (initials avatar in the UI) when nothing verifies.
 * LinkedIn remains strictly the separately configured env link.
 */
export async function resolveFounderProfile(): Promise<FounderProfile> {
  const base = getFounderProfile();
  if (base.photoUrl) return { ...base, photoSource: "env" };
  const { photoUrl, source } = await defaultFounderPhotoResolver.resolveProfilePhoto();
  return { ...base, photoUrl, photoSource: source };
}
