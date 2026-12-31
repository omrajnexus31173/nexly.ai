import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

/**
 * Persistent artifact storage for NEXLY build previews.
 *
 * Architecture (see README "Persistent storage"):
 * - Source files, checkpoints, build records and assets already persist in
 *   PostgreSQL (`project_files`, `project_checkpoints`, ...) — the database is
 *   the source of truth and survives any host.
 * - Build *staging* (materialising files for esbuild) is scratch space only:
 *   it lives in the OS temp dir for the duration of one build and is deleted
 *   afterwards. It must never hold the only copy of anything.
 * - Compiled preview artifacts (single-file HTML) are the one thing that used
 *   to live only on the server filesystem (`.nexly-builds/`), which does not
 *   survive Vercel serverless instances. They are now stored through this
 *   adapter interface:
 *     - Production: Supabase Storage (private bucket `nexly-previews`,
 *       service-role key, server-side only) — survives across instances.
 *     - Local development: a folder on disk (`NEXLY_STORAGE_DIR` or
 *       `.nexly-storage/`), so `npm run dev` works with zero cloud config.
 *   In production without Supabase Storage configured the adapter refuses to
 *   fall back to local disk silently — it throws a configuration error so the
 *   misconfiguration is loud instead of losing previews.
 *
 * Keys are tenant-scoped: `previews/<userId>/<projectId>/v<previewVersion>.html`.
 * The API layer enforces ownership (via the database) before any read; the
 * bucket itself is private and only the server-side service role can access it.
 */

export interface ArtifactStorage {
  readonly backend: "supabase" | "local";
  putPreview(userId: string, projectId: string, version: number, html: string): Promise<void>;
  getPreview(userId: string, projectId: string, version: number): Promise<string | null>;
}

function safeSegment(value: string): string {
  const cleaned = value.replace(/[^a-zA-Z0-9_-]/g, "");
  return cleaned || "unknown";
}

export function previewStorageKey(userId: string, projectId: string, version: number): string {
  const safeVersion = Number.isInteger(version) && version >= 0 ? version : 0;
  return `previews/${safeSegment(userId)}/${safeSegment(projectId)}/v${safeVersion}.html`;
}

function storageUrlPath(bucket: string, key: string): string {
  const encodedKey = key.split("/").map((part) => encodeURIComponent(part)).join("/");
  return `/storage/v1/object/${encodeURIComponent(bucket)}/${encodedKey}`;
}

export class SupabaseArtifactStorage implements ArtifactStorage {
  readonly backend = "supabase" as const;
  constructor(
    private readonly baseUrl: string,
    private readonly serviceRoleKey: string,
    private readonly bucket: string
  ) {}

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return {
      Authorization: `Bearer ${this.serviceRoleKey}`,
      apikey: this.serviceRoleKey,
      ...extra,
    };
  }

  async putPreview(userId: string, projectId: string, version: number, html: string): Promise<void> {
    const url = `${this.baseUrl}${storageUrlPath(this.bucket, previewStorageKey(userId, projectId, version))}`;
    const response = await fetch(url, {
      method: "POST",
      headers: this.headers({ "Content-Type": "text/html; charset=utf-8", "x-upsert": "true" }),
      body: html,
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new Error(`Supabase Storage upload failed (HTTP ${response.status})${detail ? `: ${detail.slice(0, 200)}` : ""}`);
    }
  }

  async getPreview(userId: string, projectId: string, version: number): Promise<string | null> {
    const url = `${this.baseUrl}${storageUrlPath(this.bucket, previewStorageKey(userId, projectId, version))}`;
    const response = await fetch(url, {
      headers: this.headers(),
      signal: AbortSignal.timeout(20_000),
    });
    if (response.status === 404) return null;
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new Error(`Supabase Storage download failed (HTTP ${response.status})${detail ? `: ${detail.slice(0, 200)}` : ""}`);
    }
    return response.text();
  }
}

export class LocalArtifactStorage implements ArtifactStorage {
  readonly backend = "local" as const;
  constructor(private readonly rootDir: string) {}

  private resolveKey(userId: string, projectId: string, version: number): string {
    const resolved = path.resolve(this.rootDir, previewStorageKey(userId, projectId, version));
    const root = path.resolve(this.rootDir);
    if (!resolved.startsWith(root + path.sep)) throw new Error("Invalid preview storage key");
    return resolved;
  }

  async putPreview(userId: string, projectId: string, version: number, html: string): Promise<void> {
    const destination = this.resolveKey(userId, projectId, version);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    // Atomic replace: write to a sibling temp file, then rename over the
    // destination so a crash mid-write can never leave a truncated artifact.
    const tmp = `${destination}.tmp-${crypto.randomBytes(6).toString("hex")}`;
    try {
      await fs.writeFile(tmp, html, "utf8");
      await fs.rename(tmp, destination);
    } catch (error) {
      await fs.rm(tmp, { force: true }).catch(() => {});
      throw error;
    }
  }

  async getPreview(userId: string, projectId: string, version: number): Promise<string | null> {
    return fs.readFile(this.resolveKey(userId, projectId, version), "utf8").catch(() => null);
  }
}

export function artifactStorageBackend(): "supabase" | "local" | "unconfigured" {
  if (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY) return "supabase";
  if (process.env.NODE_ENV === "production") return "unconfigured";
  return "local";
}

export function getArtifactStorage(): ArtifactStorage {
  const supabaseUrl = process.env.SUPABASE_URL?.replace(/\/+$/, "");
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (supabaseUrl && serviceRoleKey) {
    return new SupabaseArtifactStorage(supabaseUrl, serviceRoleKey, process.env.SUPABASE_STORAGE_BUCKET || "nexly-previews");
  }
  if (process.env.NODE_ENV === "production") {
    // Status-carrying plain Error (storage stays dependency-free; the API
    // layer reads `.status` for its message/status mapping).
    const configError = new Error(
      "Persistent preview storage is not configured for production. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY " +
        "(Supabase project nexly-platform; see README \"Persistent storage\"). Refusing to store previews on ephemeral serverless disk."
    ) as Error & { status: number };
    configError.status = 503;
    throw configError;
  }
  const rootDir = process.env.NEXLY_STORAGE_DIR || path.join(process.cwd(), ".nexly-storage");
  return new LocalArtifactStorage(rootDir);
}
