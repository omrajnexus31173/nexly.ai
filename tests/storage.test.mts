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

describe("storage failure handling", () => {
  const originalFetch = globalThis.fetch;
  after(() => {
    globalThis.fetch = originalFetch;
  });

  function fakeStore() {
    const objects = new Map<string, string>();
    let putStatus = 200;
    const stub = async (url: unknown, init?: RequestInit) => {
      const tail = decodeURIComponent(String(url).split("/object/")[1] || "");
      const key = tail.split("/").slice(1).join("/");
      if (init?.method === "POST") {
        if (putStatus !== 200) return new Response("storage error", { status: putStatus });
        objects.set(key, String(init.body));
        return new Response("ok", { status: 200 });
      }
      const value = objects.get(key);
      return value === undefined ? new Response("not found", { status: 404 }) : new Response(value, { status: 200 });
    };
    return { objects, stub: stub as typeof fetch, setPutStatus: (s: number) => { putStatus = s; } };
  }

  it("rejects unauthorized, forbidden, and missing-bucket uploads (never false-succeeds)", async () => {
    const storage = new SupabaseArtifactStorage("https://example.supabase.co", "k", "nexly-previews");
    for (const status of [401, 403, 404, 500]) {
      globalThis.fetch = (async () => new Response("no", { status })) as typeof fetch;
      await assert.rejects(() => storage.putPreview("u", "p", 1, "x"), new RegExp(`HTTP ${status}`));
    }
  });

  it("propagates timeouts and network errors instead of swallowing them", async () => {
    const storage = new SupabaseArtifactStorage("https://example.supabase.co", "k", "nexly-previews");
    globalThis.fetch = (async () => {
      throw new DOMException("The operation was aborted due to timeout", "AbortError");
    }) as typeof fetch;
    await assert.rejects(() => storage.putPreview("u", "p", 1, "x"), /aborted/i);
    await assert.rejects(() => storage.getPreview("u", "p", 1), /aborted/i);
  });

  it("keeps the previous artifact intact when an upload fails", async () => {
    const fake = fakeStore();
    globalThis.fetch = fake.stub;
    const storage = new SupabaseArtifactStorage("https://example.supabase.co", "k", "nexly-previews");
    await storage.putPreview("u1", "p1", 1, "<html>v1</html>");
    fake.setPutStatus(500);
    await assert.rejects(() => storage.putPreview("u1", "p1", 2, "<html>v2</html>"), /HTTP 500/);
    assert.equal(await storage.getPreview("u1", "p1", 1), "<html>v1</html>");
    assert.equal(await storage.getPreview("u1", "p1", 2), null);
  });

  it("retries of the same upload are idempotent (overwrite, no duplicates)", async () => {
    const fake = fakeStore();
    globalThis.fetch = fake.stub;
    const storage = new SupabaseArtifactStorage("https://example.supabase.co", "k", "nexly-previews");
    await storage.putPreview("u1", "p1", 1, "<html>same</html>");
    await storage.putPreview("u1", "p1", 1, "<html>same</html>");
    assert.equal(fake.objects.size, 1);
    await storage.putPreview("u1", "p1", 1, "<html>updated</html>");
    assert.equal(fake.objects.size, 1);
    assert.equal(await storage.getPreview("u1", "p1", 1), "<html>updated</html>");
  });

  it("local writes are atomic (no temp leftovers) and failures preserve prior artifacts", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "nexly-storage-atomic-"));
    const storage = new LocalArtifactStorage(root);
    try {
      await storage.putPreview("u1", "p1", 1, "<html>v1</html>");
      const dir = path.join(root, "previews", "u1", "p1");
      assert.deepEqual((await fs.readdir(dir)).sort(), ["v1.html"]);
      await fs.chmod(dir, 0o500);
      try {
        await assert.rejects(() => storage.putPreview("u1", "p1", 2, "<html>v2</html>"));
      } finally {
        await fs.chmod(dir, 0o700);
      }
      assert.equal(await storage.getPreview("u1", "p1", 1), "<html>v1</html>");
      assert.equal(await storage.getPreview("u1", "p1", 2), null);
      assert.deepEqual((await fs.readdir(dir)).sort(), ["v1.html"]);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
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
