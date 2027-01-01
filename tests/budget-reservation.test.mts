// Atomic budget reservation — concurrency regression tests.
//
// Before this, budget enforcement was check-then-spend: N concurrent
// calls could all read the same unspent budget and overshoot it.
// reserveUsageBudget serializes per user with pg_advisory_xact_lock and
// inserts a "reserved" ledger row inside the transaction; settled
// successes + fresh reservations count as committed spend.
//
// Requires a reachable local DB (dev PGlite on :5433); skips gracefully
// without one, like tests/provider-vision.test.mts. Uses throwaway users
// and cleans them up (FK cascade removes settings + ledger rows).
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";

process.env.DATABASE_URL ||= "postgresql://postgres:postgres@127.0.0.1:5433/postgres";
process.env.SESSION_SECRET ||= "unit-test-secret";

const providers = await import("../src/lib/ai/providers.ts");
const schema = await import("../src/db/schema.ts");
const { db, pool } = await import("../src/db/index.ts");
const { eq } = await import("drizzle-orm");

let dbOk = false;
try {
  await Promise.race([
    pool.query("select 1"),
    new Promise((_, reject) => setTimeout(() => reject(new Error("db timeout")), 3000)),
  ]);
  dbOk = true;
} catch {
  dbOk = false;
}

const model = providers.MODEL_REGISTRY.find((m) => m.id === "gpt-4.1-mini")!;
// ~1000 estimated input tokens + max output → estimateCostCents = 3¢.
const messages = [{ role: "user" as const, content: "x".repeat(4000) }];
const suffix = Math.random().toString(36).slice(2, 10);
const createdUserIds: string[] = [];

async function makeUser(budgetCents: number): Promise<string> {
  const [u] = await db.insert(schema.users).values({
    email: `budget-test-${suffix}-${createdUserIds.length}@nexly.test`,
    name: "Budget Test",
    passwordHash: "not-a-real-hash",
  }).returning({ id: schema.users.id });
  createdUserIds.push(u.id);
  await db.insert(schema.userSettings).values({
    userId: u.id, monthlyBudgetCents: budgetCents, allowPaidModels: true, theme: "light",
  });
  return u.id;
}

after(async () => {
  if (dbOk && createdUserIds.length) {
    await db.delete(schema.users).where(eq(schema.users.id, createdUserIds[0]));
    for (const id of createdUserIds.slice(1)) await db.delete(schema.users).where(eq(schema.users.id, id));
  }
  await pool.end().catch(() => {});
});

describe("atomic budget reservation", { skip: !dbOk && "requires local Postgres (PGlite :5433)" }, () => {
  it("concurrent reservations cannot overspend: exactly budget/estimate succeed", async () => {
    const userId = await makeUser(6); // $0.06 budget, 3¢ estimate → exactly 2 fit
    const attempts = await Promise.allSettled(
      Array.from({ length: 6 }, () => providers.reserveUsageBudget(userId, null, model, messages)),
    );
    const ok = attempts.filter((a) => a.status === "fulfilled");
    const bad = attempts.filter((a) => a.status === "rejected");
    assert.equal(ok.length, 2, `expected exactly 2 reservations, got ${ok.length}`);
    assert.equal(bad.length, 4);
    for (const b of bad) {
      assert.match((b as PromiseRejectedResult).reason.message, /budget is exhausted/);
    }
    const reservedTotal = ok.reduce((s, a) => s + (a as PromiseFulfilledResult<{ reservedCents: number }>).value.reservedCents, 0);
    assert.ok(reservedTotal <= 6, `reserved ${reservedTotal}¢ exceeds 6¢ budget`);
  });

  it("settle success counts once at actual cost; settle error frees the budget", async () => {
    const userId = await makeUser(6);
    const r1 = await providers.reserveUsageBudget(userId, null, model, messages);
    const r2 = await providers.reserveUsageBudget(userId, null, model, messages);
    // Budget now fully held by two 3¢ reservations.
    await assert.rejects(providers.reserveUsageBudget(userId, null, model, messages), /budget is exhausted/);

    await providers.settleBudgetReservation(r1.id, { status: "success", costCents: 2, inputTokens: 900, outputTokens: 5, errorMessage: null });
    let summary = await providers.getMonthlyUsageSummary(userId);
    assert.equal(summary.usedCents, 2);
    assert.equal(summary.requestCount, 1);

    // Releasing r2 at zero cost frees room again (2¢ settled + 3¢ new ≤ 6¢).
    await providers.settleBudgetReservation(r2.id, { status: "error", costCents: 0, inputTokens: 0, outputTokens: 0, errorMessage: "[unknown] released" });
    summary = await providers.getMonthlyUsageSummary(userId);
    assert.equal(summary.usedCents, 2, "released reservation must not count as spend");
    const r3 = await providers.reserveUsageBudget(userId, null, model, messages);
    assert.ok(r3.reservedCents >= 1);
  });

  it("stale reservations (abandoned calls) stop blocking after the TTL", async () => {
    const userId = await makeUser(6);
    const r1 = await providers.reserveUsageBudget(userId, null, model, messages);
    await providers.settleBudgetReservation(r1.id, { status: "success", costCents: 2, inputTokens: 10, outputTokens: 5, errorMessage: null });
    // Abandoned reservation: 3¢ held, created 10 minutes ago (TTL is 5 min).
    await db.insert(schema.modelUsageLogs).values({
      userId, projectId: null, provider: model.provider, model: model.id,
      inputTokens: 0, outputTokens: 0, costCents: 3, status: "reserved",
      errorMessage: "budget reservation",
      createdAt: new Date(Date.now() - 10 * 60_000),
    });
    // 2¢ settled + stale 3¢ ignored → a fresh 3¢ reservation fits in 6¢.
    const r2 = await providers.reserveUsageBudget(userId, null, model, messages);
    assert.ok(r2.id);
  });

  it("caller abort reaches the provider fetch and releases the reservation unbilled", async () => {
    const userId = await makeUser(100);
    process.env.OPENAI_API_KEY = "test-key";
    process.env.NEXLY_OPENAI_BASE_URL = "https://mock-openai.invalid/v1";
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (_url: unknown, init?: { signal?: AbortSignal }) => {
      const sig = init?.signal;
      return new Promise((_resolve, reject) => {
        if (sig?.aborted) { reject(new DOMException("Aborted", "AbortError")); return; }
        sig?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
        setTimeout(() => reject(new Error("stub fetch was never aborted")), 10_000).unref?.();
      });
    }) as typeof fetch;
    try {
      const controller = new AbortController();
      const started = Date.now();
      const pending = providers.invokeModel(userId, null, model, [{ role: "user", content: "hello" }], [], undefined, controller.signal);
      setTimeout(() => controller.abort(), 80);
      await assert.rejects(pending);
      const elapsed = Date.now() - started;
      assert.ok(elapsed < 3_000, `abort took ${elapsed}ms — signal not reaching fetch`);
    } finally {
      globalThis.fetch = realFetch;
    }
    const summary = await providers.getMonthlyUsageSummary(userId);
    assert.equal(summary.usedCents, 0, "aborted call must not be billed");
    assert.equal(summary.requestCount, 0);
    const again = await providers.reserveUsageBudget(userId, null, model, messages);
    assert.ok(again.id, "budget must be free again after the aborted call released its reservation");
  });

  it("SSE body is parsed even when the call did not request streaming (no onDelta)", async () => {
    const userId = await makeUser(100);
    process.env.OPENAI_API_KEY = "test-key";
    process.env.NEXLY_OPENAI_BASE_URL = "https://mock-openai.invalid/v1";
    const realFetch = globalThis.fetch;
    const sse = [
      'data: {"choices":[{"delta":{"content":"Hello "}}]}',
      'data: {"choices":[{"delta":{"content":"world"}}]}',
      'data: {"choices":[{"delta":{}}],"usage":{"prompt_tokens":10,"completion_tokens":2}}',
      "data: [DONE]",
      "",
      "",
    ].join("\n");
    globalThis.fetch = (async () => new Response(sse, {
      status: 200,
      headers: { "Content-Type": "text/event-stream" },
    })) as typeof fetch;
    try {
      const result = await providers.invokeModel(userId, null, model, [{ role: "user", content: "hi" }], []);
      assert.equal(result.text, "Hello world");
    } finally {
      globalThis.fetch = realFetch;
    }
    const summary = await providers.getMonthlyUsageSummary(userId);
    assert.equal(summary.requestCount, 1);
    assert.equal(summary.usedCents, 1);
  });

  it("unbudgeted account gets the clear paid-blocked error, not a reservation", async () => {
    const userId = await makeUser(0);
    await assert.rejects(
      providers.reserveUsageBudget(userId, null, model, messages),
      /Paid AI calls are blocked/,
    );
  });
});
