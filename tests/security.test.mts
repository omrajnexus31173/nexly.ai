import assert from "node:assert/strict";
import { describe, it } from "node:test";

// src/db throws at import time without DATABASE_URL; the pool itself never
// connects during these pure-function tests, so a dummy URL is sufficient.
process.env.DATABASE_URL ||= "postgresql://postgres:postgres@127.0.0.1:5433/postgres";
process.env.SESSION_SECRET ||= "unit-test-secret";

const { safeProjectPath, isDestructivePath, encryptSecret, decryptSecret, sha256 } = await import("../src/lib/security.ts");
const { inferProjectCategory } = await import("../src/lib/projects.ts");

describe("safeProjectPath", () => {
  it("accepts ordinary project paths", () => {
    assert.equal(safeProjectPath("src/App.tsx"), "src/App.tsx");
    assert.equal(safeProjectPath("index.html"), "index.html");
    assert.equal(safeProjectPath("/src/main.tsx"), "src/main.tsx");
  });
  it("rejects traversal and absolute escapes", () => {
    assert.equal(safeProjectPath("../secret.txt"), null);
    assert.equal(safeProjectPath("src/../../etc/passwd"), null);
    assert.equal(safeProjectPath("a\\..\\b"), null);
  });
  it("rejects secret-bearing paths", () => {
    assert.equal(safeProjectPath(".env"), null);
    assert.equal(safeProjectPath(".env.production"), null);
    assert.equal(safeProjectPath("config/.env.local"), null);
    assert.equal(safeProjectPath("node_modules/react/index.js"), null);
    assert.equal(safeProjectPath(".git/config"), null);
  });
  it("rejects empty and overlong paths", () => {
    assert.equal(safeProjectPath(""), null);
    assert.equal(safeProjectPath("x".repeat(241)), null);
  });
});

describe("credential vault", () => {
  it("round-trips secrets with AES-256-GCM", () => {
    const encrypted = encryptSecret("sk-test-1234567890");
    assert.notEqual(encrypted, "sk-test-1234567890");
    assert.equal(decryptSecret(encrypted), "sk-test-1234567890");
  });
  it("produces unique ciphertexts per call (random IV)", () => {
    assert.notEqual(encryptSecret("same"), encryptSecret("same"));
  });
  it("rejects malformed payloads", () => {
    assert.throws(() => decryptSecret("not-a-valid-payload"));
  });
  it("hashes deterministically for session tokens", () => {
    assert.equal(sha256("abc"), sha256("abc"));
    assert.notEqual(sha256("abc"), sha256("abd"));
  });
});

describe("project helpers", () => {
  it("flags destructive entry points", () => {
    assert.equal(isDestructivePath("package.json"), true);
    assert.equal(isDestructivePath("src/App.tsx"), true);
    assert.equal(isDestructivePath("src/components/Button.tsx"), false);
  });
  it("infers categories from descriptions", () => {
    assert.equal(inferProjectCategory("an online shop with a cart and products"), "ecommerce");
    assert.equal(inferProjectCategory("analytics dashboard for SaaS metrics"), "dashboard");
    assert.equal(inferProjectCategory("a personal portfolio website"), "website");
  });
});
