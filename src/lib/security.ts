import crypto from "node:crypto";
import { db } from "@/db";
import { auditLogs } from "@/db/schema";

const ALGORITHM = "aes-256-gcm";

function encryptionKey(): Buffer {
  const explicit = process.env.SECRET_ENCRYPTION_KEY || process.env.SESSION_SECRET;
  if (explicit) return crypto.scryptSync(explicit, "nexly-credential-vault-v1", 32);
  // Production must configure a real secret: deriving the vault key from a
  // guessable fallback would make every stored credential decryptable from
  // the public source code. Local development keeps a deterministic fallback
  // so `next dev` works with zero config; data encrypted under it must never
  // be promoted to production.
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "SECRET_ENCRYPTION_KEY (or SESSION_SECRET) must be configured in production to encrypt stored credentials. See .env.example."
    );
  }
  return crypto.scryptSync("nexly-local-dev-fallback", "nexly-credential-vault-v1", 32);
}

export function encryptSecret(value: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGORITHM, encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64url")}.${tag.toString("base64url")}.${encrypted.toString("base64url")}`;
}

export function decryptSecret(payload: string): string {
  const [ivPart, tagPart, dataPart] = payload.split(".");
  if (!ivPart || !tagPart || !dataPart) throw new Error("Invalid encrypted credential");
  const decipher = crypto.createDecipheriv(ALGORITHM, encryptionKey(), Buffer.from(ivPart, "base64url"));
  decipher.setAuthTag(Buffer.from(tagPart, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(dataPart, "base64url")), decipher.final()]).toString("utf8");
}

export function sha256(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

export function generateToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString("base64url");
}

// Signed OAuth `state` for GitHub/Vercel account linking. The value is an
// HMAC-SHA256 signature (keyed by the session secret) over a payload carrying
// the initiating user id, a random nonce, and a 10-minute expiry. Because the
// signature cannot be forged without the server secret, an attacker cannot
// craft a state that links their provider account to a victim's NEXLY account
// (login-CSRF protection) or replay a captured state later.
function oauthStateKey(): Buffer {
  const secret = process.env.SESSION_SECRET || process.env.SECRET_ENCRYPTION_KEY;
  if (secret) return crypto.createHash("sha256").update(`nexly-oauth-state-v1:${secret}`).digest();
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "SESSION_SECRET (or SECRET_ENCRYPTION_KEY) must be configured in production for signed OAuth state. See .env.example."
    );
  }
  return crypto.createHash("sha256").update("nexly-oauth-state-v1:nexly-local-dev-fallback").digest();
}

export function createOAuthState(provider: string, userId: string): string {
  const payload = Buffer.from(
    JSON.stringify({ userId, exp: Date.now() + 10 * 60_000, nonce: crypto.randomBytes(16).toString("base64url") }),
    "utf8"
  ).toString("base64url");
  const signature = crypto.createHmac("sha256", oauthStateKey()).update(`${provider}.${payload}`).digest("base64url");
  return `${payload}.${signature}`;
}

export function verifyOAuthState(provider: string, state: string | null): string | null {
  if (!state) return null;
  const dot = state.indexOf(".");
  if (dot <= 0) return null;
  const payload = state.slice(0, dot);
  const signature = state.slice(dot + 1);
  const expected = crypto.createHmac("sha256", oauthStateKey()).update(`${provider}.${payload}`).digest();
  const actual = Buffer.from(signature, "base64url");
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { userId?: unknown; exp?: unknown };
    if (typeof data.userId !== "string" || typeof data.exp !== "number" || Date.now() > data.exp) return null;
    return data.userId;
  } catch {
    return null;
  }
}

const FORBIDDEN_SEGMENTS = new Set(["node_modules", ".git", ".next", "dist", ".env", ".env.local", "secrets"]);
const FORBIDDEN_FILES = new Set([".env", ".env.local", ".env.production", "package-lock.json", "yarn.lock", "pnpm-lock.yaml"]);

export function safeProjectPath(input: string): string | null {
  if (!input || typeof input !== "string" || input.length > 240) return null;
  const normalized = input.replace(/\\/g, "/").replace(/^\/+/, "").trim();
  if (!normalized || normalized.includes("\0") || normalized.includes("..") || normalized.startsWith("~")) return null;
  const parts = normalized.split("/").filter(Boolean);
  if (parts.some((part) => FORBIDDEN_SEGMENTS.has(part) || part.startsWith(".env") || part.startsWith(".") && part === ".git")) return null;
  if (FORBIDDEN_FILES.has(parts[parts.length - 1].toLowerCase()) || parts.some((p) => p.toLowerCase().includes(".env."))) return null;
  return parts.join("/");
}

export function isDestructivePath(path: string): boolean {
  return ["package.json", "index.html", "src/main.tsx", "src/App.tsx", "vite.config.ts"].includes(path);
}

// In-memory sliding-window limiter. For multi-instance production use a shared Redis/Postgres store.
const buckets = new Map<string, { count: number; resetAt: number }>();
export function rateLimit(key: string, limit = 30, windowMs = 60_000): { allowed: boolean; retryAfter: number } {
  const now = Date.now();
  const current = buckets.get(key);
  if (!current || current.resetAt < now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfter: 0 };
  }
  if (current.count >= limit) {
    return { allowed: false, retryAfter: Math.ceil((current.resetAt - now) / 1000) };
  }
  current.count++;
  return { allowed: true, retryAfter: 0 };
}

export async function recordAudit(userId: string | null, projectId: string | null, action: string, details: Record<string, unknown> = {}) {
  try {
    await db.insert(auditLogs).values({ userId, projectId, action, details });
  } catch (error) {
    console.error("Audit write failed", error);
  }
}

export class HttpError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

function postgresErrorCode(error: unknown): string | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current && typeof current === "object"; depth++) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return code;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

const NETWORK_CODES = new Set(["ECONNREFUSED", "ENOTFOUND", "ETIMEDOUT", "ECONNRESET", "EAI_AGAIN", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_SOCKET", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"]);

function hasNetworkError(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current && typeof current === "object"; depth++) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string" && NETWORK_CODES.has(code)) return true;
    if (current instanceof TypeError && current.message === "fetch failed") return true;
    if ((current as { name?: unknown }).name === "TimeoutError") return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

export function apiErrorResponse(error: unknown): Response {
  // A malformed UUID (or other invalid identifier) reaches PostgreSQL and
  // fails with 22P02; answer a clean 404 instead of leaking raw SQL.
  if (postgresErrorCode(error) === "22P02") {
    return Response.json({ error: "Resource not found" }, { status: 404 });
  }
  // request.json() throws SyntaxError on malformed bodies.
  if (error instanceof SyntaxError) {
    return Response.json({ error: "Invalid request body" }, { status: 400 });
  }
  // Upstream network failures (undici fetch errors) become a clean 502.
  if (hasNetworkError(error)) {
    return Response.json({ error: "Could not reach an external service. Please try again shortly." }, { status: 502 });
  }
  const hasStatus = typeof error === "object" && error !== null && "status" in error && typeof error.status === "number";
  const status = hasStatus ? (error as { status: number }).status : 500;
  const rawMessage = error instanceof Error ? error.message : "Unexpected server error";
  if (status >= 500) console.error("API error:", error);
  // Errors carrying an explicit status have safe, user-facing messages.
  // Unexpected 500s stay generic in production so internals never leak.
  const message = status >= 500 && !hasStatus && process.env.NODE_ENV === "production" ? "Unexpected server error" : rawMessage;
  return Response.json({ error: message }, { status });
}
