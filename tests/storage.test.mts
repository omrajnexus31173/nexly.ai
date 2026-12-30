import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

const { LocalArtifactStorage, SupabaseArtifactStorage, previewStorageKey, getArtifactStorage, artifactStorageBackend } =
  await import("../src/lib/storage.ts");

describe("previewStorageKey", () => {
  it("builds tenant-scoped versioned keys", () => {
    assert.equal(previewStorageKey("user-1", "proj-2", 3), "previews/user-1/proj-2/v3.html");
  });
  it("sanitizes hostile segments and clamps bad versions", () => {
    assert.equal(previewStorageKey("../../etc", "a/b", -5), "previews/etc/ab/v0.html");
    assert.equal(previewStorageKey("u", "p", 1.5), "previews/u/p/v0.html");
  });
});

describe("LocalArtifactStorage", () => {
  it("round-trips previews per version and returns null for misses", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "nexly-storage-test-"));
    try {
      const storage = new LocalArtifactStorage(root);
      assert.equal(storage.backend, "local");
      assert.equal(await storage.getPreview("u1", "p1", 1), null);
      await storage.putPreview("u1", "p1", 1, "<html>v1</html>");
      await storage.putPreview("u1", "p1", 2, "<html>v2</html>");
      assert.equal(await storage.getPreview("u1", "p1", 1), "<html>v1</html>");
      assert.equal(await storage.getPreview("u1", "p1", 2), "<html>v2</html>");
      assert.equal(await storage.getPreview("u2", "p1", 2), null);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});

describe("SupabaseArtifactStorage (stubbed fetch)", () => {
  const originalFetch = globalThis.fetch;
  after(() => {
    globalThis.fetch = originalFetch;
  });

  it("PUTs with upsert header to the bucket-scoped object URL", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return new Response("ok", { status: 200 });
    }) as typeof fetch;
    const storage = new SupabaseArtifactStorage("https://example.supabase.co", "test-service-key", "nexly-previews");
    await storage.putPreview("user-1", "proj-2", 3, "<html>x</html>");
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /\/storage\/v1\/object\/nexly-previews\/previews\/user-1\/proj-2\/v3\.html$/);
    const headers = calls[0].init?.headers as Record<string, string>;
    assert.equal(headers["x-upsert"], "true");
    assert.equal(headers.Authorization, "Bearer test-service-key");
    assert.equal(headers.apikey, "test-service-key");
    assert.equal(calls[0].init?.body, "<html>x</html>");
  });

  it("GETs previews, maps 404 to null, and throws on other failures", async () => {
    const storage = new SupabaseArtifactStorage("https://example.supabase.co", "k", "b");
    globalThis.fetch = (async () => new Response("<html>live</html>", { status: 200 })) as typeof fetch;
    assert.equal(await storage.getPreview("u", "p", 1), "<html>live</html>");
    globalThis.fetch = (async () => new Response("not found", { status: 404 })) as typeof fetch;
    assert.equal(await storage.getPreview("u", "p", 1), null);
    globalThis.fetch = (async () => new Response("boom", { status: 500 })) as typeof fetch;
    await assert.rejects(() => storage.getPreview("u", "p", 1), /HTTP 500/);
  });
});

describe("getArtifactStorage factory", () => {
  const saved = {
    url: process.env.SUPABASE_URL,
    key: process.env.SUPABASE_SERVICE_ROLE_KEY,
    nodeEnv: process.env.NODE_ENV,
  };
  after(() => {
    for (const [name, value] of [["SUPABASE_URL", saved.url], ["SUPABASE_SERVICE_ROLE_KEY", saved.key], ["NODE_ENV", saved.nodeEnv]] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  it("selects local storage in development without Supabase config", () => {
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    process.env.NODE_ENV = "test";
    assert.equal(artifactStorageBackend(), "local");
    assert.equal(getArtifactStorage().backend, "local");
  });

  it("refuses local-disk fallback in production without Supabase config", () => {
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    process.env.NODE_ENV = "production";
    assert.equal(artifactStorageBackend(), "unconfigured");
    assert.throws(() => getArtifactStorage(), /SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY/);
  });

  it("selects Supabase storage when configured", () => {
    process.env.SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "k";
    process.env.NODE_ENV = "production";
    assert.equal(artifactStorageBackend(), "supabase");
    assert.equal(getArtifactStorage().backend, "supabase");
  });
});
