import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { checkInviteCode, inviteGateEnabled, isOwnerEmail, parseEnvList } from "../src/lib/beta-access.ts";
import { parseFeedbackBody, FEEDBACK_CATEGORIES } from "../src/lib/feedback.ts";
process.env.DATABASE_URL ||= "postgresql://postgres:postgres@127.0.0.1:5433/postgres";
const { computeBetaMetrics } = await import("../src/lib/admin-metrics.ts");
type BetaMetricsRaw = Parameters<typeof computeBetaMetrics>[0];

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

// ---------- beta-access: invite gate ----------

test("invite gate is open when BETA_INVITE_CODES is unset (today's behavior)", () => {
  delete process.env.BETA_INVITE_CODES;
  assert.equal(inviteGateEnabled(), false);
  assert.equal(checkInviteCode(null), true);
  assert.equal(checkInviteCode("anything"), true);
});

test("invite gate accepts listed codes and rejects others when enabled", () => {
  process.env.BETA_INVITE_CODES = "alpha-code-123, beta-code-456";
  try {
    assert.equal(inviteGateEnabled(), true);
    assert.equal(checkInviteCode("alpha-code-123"), true);
    assert.equal(checkInviteCode("beta-code-456"), true);
    assert.equal(checkInviteCode(" beta-code-456 "), true, "trimmed");
    assert.equal(checkInviteCode("wrong-code"), false);
    assert.equal(checkInviteCode(""), false);
    assert.equal(checkInviteCode(null), false);
    assert.equal(checkInviteCode(undefined), false);
    // Prefix/suffix tricks must not match.
    assert.equal(checkInviteCode("alpha-code-1234"), false);
    assert.equal(checkInviteCode("alpha-code-12"), false);
  } finally {
    delete process.env.BETA_INVITE_CODES;
  }
});

test("parseEnvList trims, drops empties, tolerates null/undefined", () => {
  assert.deepEqual(parseEnvList(undefined), []);
  assert.deepEqual(parseEnvList(null), []);
  assert.deepEqual(parseEnvList(""), []);
  assert.deepEqual(parseEnvList(" a, ,b ,"), ["a", "b"]);
});

// ---------- beta-access: owner identity ----------

test("owner allowlist: nobody is owner when unset; case-insensitive match when set", () => {
  delete process.env.NEXLY_OWNER_EMAILS;
  assert.equal(isOwnerEmail("owner@nexly.ai"), false);
  process.env.NEXLY_OWNER_EMAILS = "Owner@Nexly.AI, second@example.com";
  try {
    assert.equal(isOwnerEmail("owner@nexly.ai"), true);
    assert.equal(isOwnerEmail("OWNER@NEXLY.AI"), true);
    assert.equal(isOwnerEmail(" second@example.com "), true);
    assert.equal(isOwnerEmail("tester@example.com"), false);
    assert.equal(isOwnerEmail(null), false);
    assert.equal(isOwnerEmail(undefined), false);
    assert.equal(isOwnerEmail(""), false);
  } finally {
    delete process.env.NEXLY_OWNER_EMAILS;
  }
});

// ---------- feedback parser: consent contract ----------

test("feedback: valid submission without excerpt passes", () => {
  const r = parseFeedbackBody({ category: "bug", message: "The preview button froze." });
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.equal(r.value.category, "bug");
    assert.equal(r.value.excerpt, null);
    assert.equal(r.value.consentGiven, false);
  }
});

test("feedback: excerpt is DROPPED when consent is not given", () => {
  const r = parseFeedbackBody({ category: "incorrect_answer", message: "Wrong total.", excerpt: "secret conversation text" });
  assert.equal(r.ok, true);
  if (r.ok) assert.equal(r.value.excerpt, null, "server must drop excerpt without consent");
});

test("feedback: excerpt kept only with literal boolean true consent", () => {
  const kept = parseFeedbackBody({ category: "document_issue", message: "Page 3 answer wrong.", excerpt: "the prompt was X", consent: true });
  assert.equal(kept.ok, true);
  if (kept.ok) assert.equal(kept.value.excerpt, "the prompt was X");

  for (const fake of ["true", "yes", 1, {}, []]) {
    const r = parseFeedbackBody({ category: "general", message: "hi", excerpt: "nope", consent: fake });
    assert.equal(r.ok, true);
    if (r.ok) assert.equal(r.value.excerpt, null, `consent=${JSON.stringify(fake)} must not keep excerpt`);
  }
});

test("feedback: invalid category / empty message / overlong message rejected", () => {
  assert.equal(parseFeedbackBody({ category: "spam", message: "x" }).ok, false);
  assert.equal(parseFeedbackBody({ category: "bug", message: "   " }).ok, false);
  assert.equal(parseFeedbackBody(null).ok, false);
  assert.equal(parseFeedbackBody("nope").ok, false);
  assert.equal(parseFeedbackBody({ category: "general", message: "x".repeat(2001) }).ok, false);
  for (const c of FEEDBACK_CATEGORIES) {
    assert.equal(parseFeedbackBody({ category: c, message: "ok" }).ok, true, `category ${c} accepted`);
  }
});

// ---------- admin metrics computation ----------

function raw(over: Partial<BetaMetricsRaw>): BetaMetricsRaw {
  return {
    totalUsers: 10, registrations7d: 3, registrations30d: 5,
    active1d: 1, active7d: 2, active30d: 4,
    totalConversations: 42, success30d: 100, failed30d: 0,
    modelDistribution: [], attachmentMessages30d: 0,
    failureErrors: [], uploadRejectionEvents: [], feedbackEvents: [],
    ...over,
  };
}

test("metrics: failure kinds parsed from bracketed error prefix", () => {
  const m = computeBetaMetrics(raw({
    failureErrors: [
      { provider: "openai", errorMessage: "[rate_limit] 429 Too Many Requests" },
      { provider: "openai", errorMessage: "[rate_limit] 429" },
      { provider: "anthropic", errorMessage: "[auth] 401 Invalid API key" },
      { provider: "gemini", errorMessage: "socket hang up" },
    ],
  }));
  const byKey = Object.fromEntries(m.providerFailures30d.map((f) => [`${f.provider}/${f.kind}`, f.count]));
  assert.equal(byKey["openai/rate_limit"], 2);
  assert.equal(byKey["anthropic/auth"], 1);
  assert.equal(byKey["gemini/unknown"], 1);
});

test("metrics: upload rejections sum detail counts; feedback grouped by category (no text)", () => {
  const m = computeBetaMetrics(raw({
    uploadRejectionEvents: [{ details: { count: 2 } }, { details: { count: 1 } }, { details: {} }, { details: { count: "x" } }],
    feedbackEvents: [
      { details: { category: "bug", message: "should not appear in metrics" } },
      { details: { category: "bug" } },
      { details: { category: "feature_request" } },
    ],
  }));
  assert.equal(m.uploadRejections30d, 3);
  assert.equal(m.feedback30d.total, 3);
  assert.deepEqual(m.feedback30d.byCategory, { bug: 2, feature_request: 1 });
  assert.equal(JSON.stringify(m).includes("should not appear"), false, "metrics must never include feedback text");
  assert.ok(m.definitions.registeredUsers && m.definitions.activeUsers, "definitions included");
});

// ---------- wiring: routes enforce the gates ----------

test("register route checks the invite code before creating any user", async () => {
  const src = await read("src/app/api/auth/register/route.ts");
  const checkAt = src.indexOf("checkInviteCode");
  const insertAt = src.indexOf(".insert(users)");
  assert.ok(checkAt > -1 && insertAt > -1 && checkAt < insertAt, "invite check precedes user creation");
  assert.match(src, /status: 403/);
});

test("demo route is blocked while the invite gate is on (no fake accounts during beta)", async () => {
  const src = await read("src/app/api/auth/demo/route.ts");
  assert.match(src, /inviteGateEnabled\(\)/);
  assert.ok(src.indexOf("inviteGateEnabled()") < src.indexOf("createIsolatedDemoUser()"));
});

test("metrics route requires sign-in AND owner allowlist before reading metrics", async () => {
  const src = await read("src/app/api/admin/metrics/route.ts");
  assert.match(src, /getCurrentUser\(\)/);
  assert.match(src, /isOwnerEmail\(user\.email\)/);
  assert.match(src, /status: 403/);
  assert.ok(src.indexOf("isOwnerEmail") < src.indexOf("fetchBetaMetrics()"));
});

test("feedback route requires auth, rate-limits, and stores via the private audit log only", async () => {
  const src = await read("src/app/api/feedback/route.ts");
  assert.match(src, /getCurrentUser\(\)/);
  assert.match(src, /status: 401/);
  assert.match(src, /rateLimit/);
  assert.match(src, /recordAudit\(user\.id, null, "user_feedback"/);
  // No conversation/document reads — nothing auto-attached.
  assert.doesNotMatch(src, /projectMessages|conversations|attachments/);
});

test("workspace exposes the feedback modal from its menu", async () => {
  const client = await read("src/components/WorkspaceClient.tsx");
  assert.match(client, /FeedbackModal/);
  assert.match(client, /Send feedback/);
  const modals = await read("src/components/WorkspaceModals.tsx");
  assert.match(modals, /export function FeedbackModal/);
  assert.match(modals, /explicit consent/i);
  assert.match(modals, /do <strong>not<\/strong> attach your conversations, documents, or API keys/);
});

test("auth page shows the invite field only in register mode during invite-only beta", async () => {
  const src = await read("src/app/auth/page.tsx");
  assert.match(src, /Beta invite code/);
  assert.match(src, /mode === "register" && \(betaEnabled \|\| inviteCode\)/);
  assert.match(src, /\/api\/auth\/beta-status/);
});

test("no migration: schema unchanged by the beta features (backward compatible)", async () => {
  const src = await read("src/db/schema.ts");
  assert.doesNotMatch(src, /beta_|inviteCodes|feedbackTable|userFeedback/);
});
