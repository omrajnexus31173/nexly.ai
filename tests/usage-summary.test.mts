// Usage accounting math for the header usage ring.
//
// The source of truth is the server-side ledger (model_usage_logs):
// successful calls only, each priced by model token rates. These tests
// pin the pure computation that turns a ledger aggregate + the user's
// configured monthly budget into the values the ring displays —
// including the honest "unbudgeted" state (this app has no unlimited
// plan; a zero budget means paid models are paused by design).
import { describe, it } from "node:test";
import assert from "node:assert/strict";

const { computeUsageSummary, formatCents } = await import("../src/lib/usage-summary.ts");

const base = {
  spentCents: 0,
  budgetCents: 10_000,
  allowPaidModels: true,
  requestCount: 0,
  inputTokens: 0,
  outputTokens: 0,
  periodStart: "2026-12-01T00:00:00.000Z",
  periodEnd: "2027-01-01T00:00:00.000Z",
};

describe("usage calculation (spent vs budget)", () => {
  it("35% example: used / remaining / total are exact", () => {
    const s = computeUsageSummary({ ...base, spentCents: 3_500, requestCount: 35 });
    assert.equal(s.usedCents, 3_500);
    assert.equal(s.remainingCents, 6_500);
    assert.equal(s.totalCents, 10_000);
    assert.equal(s.percent, 35);
    assert.equal(s.ringPercent, 35);
    assert.equal(s.state, "normal");
    assert.equal(s.overByCents, 0);
  });

  it("zero usage on a fresh budget is 0% normal", () => {
    const s = computeUsageSummary({ ...base });
    assert.equal(s.percent, 0);
    assert.equal(s.remainingCents, 10_000);
    assert.equal(s.state, "normal");
  });

  it("fractional percentages round to one decimal for display, ring to int", () => {
    const s = computeUsageSummary({ ...base, spentCents: 3_333 });
    assert.equal(s.percent, 33.3);
    assert.equal(s.ringPercent, 33);
    assert.equal(s.remainingCents, 6_667);
  });
});

describe("ring states by threshold", () => {
  const cases: Array<[number, string]> = [
    [0, "normal"], [6_999, "normal"],
    [7_000, "warning"], [8_999, "warning"],
    [9_000, "nearly"], [9_999, "nearly"],
    [10_000, "exhausted"], [15_000, "exhausted"],
  ];
  for (const [spent, state] of cases) {
    it(`spent $${(spent / 100).toFixed(2)} of $100.00 → ${state}`, () => {
      assert.equal(computeUsageSummary({ ...base, spentCents: spent }).state, state);
    });
  }

  it("over-budget spend keeps the true percentage but clamps the ring", () => {
    const s = computeUsageSummary({ ...base, spentCents: 15_000 });
    assert.equal(s.percent, 150);
    assert.equal(s.ringPercent, 100);
    assert.equal(s.remainingCents, 0);
    assert.equal(s.overByCents, 5_000);
  });
});

describe("unbudgeted accounts (no unlimited-plan fiction)", () => {
  it("zero budget reports unbudgeted with null percent, never a fake percentage", () => {
    const s = computeUsageSummary({ ...base, budgetCents: 0, spentCents: 250 });
    assert.equal(s.state, "unbudgeted");
    assert.equal(s.percent, null);
    assert.equal(s.ringPercent, 0);
    assert.equal(s.usedCents, 250);
    assert.equal(s.remainingCents, 0);
  });

  it("paid usage disabled with a budget still renders the real percentage", () => {
    const s = computeUsageSummary({ ...base, allowPaidModels: false, spentCents: 2_000 });
    assert.equal(s.percent, 20);
    assert.equal(s.state, "normal");
    assert.equal(s.allowPaidModels, false);
  });
});

describe("input hygiene", () => {
  it("negative / NaN ledger values normalize to zero instead of corrupting the ring", () => {
    const s = computeUsageSummary({ ...base, spentCents: -500, budgetCents: 10_000, requestCount: -3 });
    assert.equal(s.usedCents, 0);
    assert.equal(s.requestCount, 0);
  });
});

describe("formatCents", () => {
  it("formats dollars with commas and two decimals", () => {
    assert.equal(formatCents(0), "$0.00");
    assert.equal(formatCents(5), "$0.05");
    assert.equal(formatCents(3500), "$35.00");
    assert.equal(formatCents(123456), "$1,234.56");
    assert.equal(formatCents(-250), "-$2.50");
  });
});
