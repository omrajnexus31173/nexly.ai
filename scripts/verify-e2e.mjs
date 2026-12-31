import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { Buffer } from "node:buffer";

const BASE = process.env.NEXLY_TEST_BASE || "http://127.0.0.1:3000";
const DB_URL = process.env.DATABASE_URL || "postgresql://postgres:postgres@127.0.0.1:5433/postgres";
// Use the project's own pg driver instead of requiring a system psql binary.
const { default: pg } = await import("pg");
const pool = new pg.Pool({ connectionString: DB_URL });
const results = [];
function pass(name) { results.push(name); console.log(`PASS ${name}`); }

async function req(path, { cookie, method = "GET", body } = {}) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(`${BASE}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: "manual" });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* html/text */ }
  return { status: response.status, json, text, headers: response.headers };
}

function cookieFrom(res) {
  const raw = res.headers.get("set-cookie") || "";
  return raw.split(";")[0];
}

async function runAgent(cookie, projectId, prompt, mode = "build", preference = "local") {
  const res = await fetch(`${BASE}/api/projects/${projectId}/agent`, {
    method: "POST",
    headers: { Cookie: cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ prompt, mode, preference }),
  });
  assert.equal(res.status, 200, `agent HTTP ${res.status}`);
  const text = await res.text();
  const events = text.split("\n").filter((line) => line.startsWith("data: ")).map((line) => JSON.parse(line.slice(6)));
  return events;
}

try {
  const health = await req("/api/health");
  assert.equal(health.status, 200);
  assert.equal(health.json.ok, true);
  pass("Health endpoint connects to PostgreSQL");

  const landing = await req("/");
  assert.equal(landing.status, 200);
  assert.match(landing.text, /Build anything/);
  pass("Landing page renders NEXLY identity");

  const unauth = await req("/api/projects");
  assert.equal(unauth.status, 401);
  pass("Unauthenticated project API is blocked");

  const suffix = Math.random().toString(36).slice(2, 9);
  const emailA = `verify-a-${suffix}@nexly.test`;
  const emailB = `verify-b-${suffix}@nexly.test`;
  const password = "NexlyVerify2026!";
  const registerA = await req("/api/auth/register", { method: "POST", body: { name: "Verify Alice", email: emailA, password } });
  assert.equal(registerA.status, 201, JSON.stringify(registerA.json));
  const cookieA = cookieFrom(registerA);
  assert.ok(cookieA.startsWith("nexly_session="));
  const userAId = registerA.json.user.id;
  pass("User A registration and welcome project creation");

  const registerB = await req("/api/auth/register", { method: "POST", body: { name: "Verify Bob", email: emailB, password } });
  assert.equal(registerB.status, 201);
  const cookieB = cookieFrom(registerB);
  const userBId = registerB.json.user.id;
  pass("User B registration");

  const projectsA = await req("/api/projects", { cookie: cookieA });
  assert.ok(projectsA.json.projects.length >= 1);
  assert.equal(projectsA.json.projects[0].lastBuildStatus, "success");
  assert.ok(projectsA.json.projects[0].fileCount >= 8);
  const welcomeId = projectsA.json.projects[0].id;
  const previewWelcome = await req(`/api/preview/${welcomeId}`, { cookie: cookieA });
  assert.equal(previewWelcome.status, 200);
  assert.ok(previewWelcome.text.includes("bundle") || previewWelcome.text.includes("function"));
  assert.ok(previewWelcome.text.length > 50_000, "compiled React preview should be substantial");
  pass("Welcome React project has real source files and compiled live preview");
  const workspacePage = await req(`/projects/${welcomeId}`, { cookie: cookieA });
  assert.equal(workspacePage.status, 200);
  assert.match(workspacePage.text, /New Chat/);
  assert.match(workspacePage.text, /Chats/);
  assert.match(workspacePage.text, /> Plan</);
  assert.match(workspacePage.text, /Preview/);
  const dashboardPage = await req(`/dashboard`, { cookie: cookieA });
  assert.equal(dashboardPage.status, 200);
  pass("Workspace and dashboard pages server-render without errors");

  const forbiddenRead = await req(`/api/projects/${welcomeId}`, { cookie: cookieB });
  assert.equal(forbiddenRead.status, 404);
  const forbiddenPreview = await req(`/api/preview/${welcomeId}`, { cookie: cookieB });
  assert.equal(forbiddenPreview.status, 404);
  pass("Cross-user project and preview access denied");

  const planned = await req("/api/projects", { cookie: cookieA, method: "POST", body: { name: "Orbit CRM", description: "A clean customer relationship dashboard with lead tracking, revenue metrics, filtering, and a customer feedback section.", stack: "react", planningMode: "plan-first", instructions: "Preserve indigo branding and keep all changes minimal." } });
  assert.equal(planned.status, 201);
  const projectId = planned.json.project.id;
  const beforeBundle = await req(`/api/projects/${projectId}`, { cookie: cookieA });
  assert.equal(beforeBundle.json.files.length, 0);
  assert.ok(beforeBundle.json.project.plan.steps.length >= 3);
  assert.equal(beforeBundle.json.instructions.length, 1);
  pass("Plan-first project persists specification, plan, and instruction without files");

  const chatEvents = await runAgent(cookieA, projectId, "What architecture was designed for this project?", "chat", "local");
  assert.ok(chatEvents.some((e) => e.type === "final" && e.message.includes("Stack")));
  const afterChat = await req(`/api/projects/${projectId}`, { cookie: cookieA });
  assert.equal(afterChat.json.files.length, 0);
  pass("Chat mode inspects context without editing files");

  const planEvents = await runAgent(cookieA, projectId, "Add reporting exports and clarify data model", "plan", "local");
  assert.ok(planEvents.some((e) => e.type === "plan"));
  const afterPlan = await req(`/api/projects/${projectId}`, { cookie: cookieA });
  assert.equal(afterPlan.json.files.length, 0);
  pass("Plan mode revises roadmap without editing files");

  const approval = await req(`/api/projects/${projectId}`, { cookie: cookieA, method: "PATCH", body: { approvePlan: true } });
  assert.equal(approval.status, 200);
  const buildEvents = await runAgent(cookieA, projectId, "Build the approved CRM application now", "build", "local");
  assert.ok(buildEvents.some((e) => e.type === "build" && e.data?.status === "success"));
  const builtBundle = await req(`/api/projects/${projectId}`, { cookie: cookieA });
  assert.ok(builtBundle.json.files.length >= 9);
  assert.equal(builtBundle.json.project.lastBuildStatus, "success");
  const previewCRM = await req(`/api/preview/${projectId}`, { cookie: cookieA });
  assert.ok(previewCRM.text.length > 50_000);
  pass("Build mode generates 9+ files, verifies compilation, and serves live preview");

  const editEvents = await runAgent(cookieA, projectId, "Switch accent to emerald green and add a customer feedback section", "build", "local");
  assert.ok(editEvents.some((e) => e.type === "final" && e.message.includes("Updated")));
  const editedBundle = await req(`/api/projects/${projectId}`, { cookie: cookieA });
  const styles = editedBundle.json.files.find((f) => f.path === "src/styles.css").content;
  const data = editedBundle.json.files.find((f) => f.path === "src/data.ts").content;
  assert.ok(styles.includes("#059669"), "CSS should reflect emerald accent");
  assert.ok(data.includes("customer feedback"), "Feature list should include requested section");
  assert.equal(editedBundle.json.instructions.length, 1);
  pass("Agent modifies existing CSS/data files and preserves persistent instructions");

  const badData = data + "\nexport const broken = <<<;\n";
  const corrupt = await req(`/api/projects/${projectId}/files`, { cookie: cookieA, method: "POST", body: { path: "src/data.ts", content: badData } });
  assert.equal(corrupt.status, 200);
  const failedBuild = await req(`/api/projects/${projectId}/build`, { cookie: cookieA, method: "POST", body: { checkpoint: true } });
  assert.equal(failedBuild.status, 200);
  assert.equal(failedBuild.json.result.status, "failed");
  assert.ok(failedBuild.json.result.diagnostics.length > 0);
  const repairEvents = await runAgent(cookieA, projectId, "Fix the compiler error", "build", "local");
  assert.ok(repairEvents.some((e) => e.type === "build" && e.data?.status === "success"));
  const repairedBundle = await req(`/api/projects/${projectId}`, { cookie: cookieA });
  assert.equal(repairedBundle.json.project.lastBuildStatus, "success");
  assert.ok(repairedBundle.json.checkpoints.length >= 2);
  pass("Build detects syntax error, creates recovery checkpoint, and agent repairs file");

  const cpResult = await req(`/api/projects/${projectId}/checkpoints`, { cookie: cookieA, method: "POST", body: { label: "Before safe delete" } });
  assert.equal(cpResult.status, 200);
  const deleted = await req(`/api/projects/${projectId}/files`, { cookie: cookieA, method: "POST", body: { path: "README.md", action: "delete" } });
  assert.equal(deleted.status, 200);
  const restored = await req(`/api/projects/${projectId}/checkpoints`, { cookie: cookieA, method: "POST", body: { action: "restore", checkpointId: cpResult.json.checkpoint.id } });
  assert.equal(restored.status, 200);
  const afterRestore = await req(`/api/projects/${projectId}`, { cookie: cookieA });
  assert.ok(afterRestore.json.files.some((f) => f.path === "README.md"));
  pass("Checkpoint create, file deletion safeguard, and restore work");

  const zipRes = await fetch(`${BASE}/api/projects/${projectId}/download`, { headers: { Cookie: cookieA } });
  assert.equal(zipRes.status, 200);
  const zipBytes = new Uint8Array(await zipRes.arrayBuffer());
  assert.equal(zipBytes[0], 0x50);
  assert.equal(zipBytes[1], 0x4b);
  pass("Project ZIP download contains valid ZIP archive");

  const settingsBefore = await req("/api/settings", { cookie: cookieA });
  assert.equal(settingsBefore.json.settings.allowPaidModels, false);
  const blockedPaid = await runAgent(cookieA, projectId, "Try external model", "chat", "openai");
  assert.ok(blockedPaid.some((e) => e.type === "error" && e.message.includes("not configured")));
  const settingsAfter = await req("/api/settings", { cookie: cookieA });
  assert.equal(settingsAfter.json.usage.length, 0);
  pass("Unconfigured paid provider is blocked without making any external API call");

  for (const [stack, expectedFile] of [["next", "app/page.tsx"], ["node", "server/index.mjs"], ["html", "styles.css"]]) {
    const created = await req("/api/projects", { cookie: cookieA, method: "POST", body: { name: `Verify ${stack.toUpperCase()} App`, description: `A responsive ${stack} product workspace for project tracking and analytics.`, stack, planningMode: "instant" } });
    assert.equal(created.status, 201);
    const sid = created.json.project.id;
    const bundle = await req(`/api/projects/${sid}`, { cookie: cookieA });
    assert.equal(bundle.json.project.lastBuildStatus, "success", `${stack} build failed: ${JSON.stringify(bundle.json.builds[0]?.diagnostics)}`);
    assert.ok(bundle.json.files.some((f) => f.path === expectedFile));
    const preview = await req(`/api/preview/${sid}`, { cookie: cookieA });
    assert.equal(preview.status, 200);
    assert.ok(preview.text.length > 1000);
    pass(`${stack.toUpperCase()} stack builds and serves actual preview`);
  }

  // Independent conversations: create, scope messages, attachments, isolation.
  const convList = await req(`/api/projects/${welcomeId}/conversations`, { cookie: cookieA });
  assert.equal(convList.status, 200);
  assert.ok(convList.json.conversations.length >= 1, "default conversation should exist");
  const defaultConvId = convList.json.conversations[0].id;
  const newConv = await req(`/api/projects/${welcomeId}/conversations`, { cookie: cookieA, method: "POST", body: { title: "Design pass" } });
  assert.equal(newConv.status, 201);
  const attachRes = await fetch(`${BASE}/api/projects/${welcomeId}/agent`, {
    method: "POST",
    headers: { Cookie: cookieA, "Content-Type": "application/json" },
    body: JSON.stringify({ prompt: "Summarize the attached note in one line.", mode: "chat", preference: "local", conversationId: newConv.json.conversation.id, attachments: [{ name: "note.txt", kind: "text", content: "The launch checklist must ship on Friday with the pricing page." }] }),
  });
  assert.equal(attachRes.status, 200);
  await attachRes.text();
  const bundleConv = await req(`/api/projects/${welcomeId}`, { cookie: cookieA });
  const convMessages = bundleConv.json.messages.filter((m) => m.conversationId === newConv.json.conversation.id);
  assert.ok(convMessages.some((m) => m.role === "user" && m.content.includes("Summarize the attached note")), "message scoped to new conversation");
  assert.ok(convMessages.some((m) => m.role === "user" && Array.isArray(m.metadata?.attachments)), "attachment metadata persisted");
  assert.ok(!bundleConv.json.messages.filter((m) => m.conversationId === defaultConvId).some((m) => m.content.includes("Summarize the attached note")), "conversations stay isolated");
  pass("Independent conversations persist, scope messages, and carry attachments");

  // Pinned projects round-trip.
  const pinRes = await req(`/api/projects/${welcomeId}`, { cookie: cookieA, method: "PATCH", body: { isPinned: true } });
  assert.equal(pinRes.status, 200);
  assert.equal(pinRes.json.project.isPinned, true);
  const listPinned = await req(`/api/projects`, { cookie: cookieA });
  assert.ok(listPinned.json.projects.find((x) => x.id === welcomeId)?.isPinned === true);
  await req(`/api/projects/${welcomeId}`, { cookie: cookieA, method: "PATCH", body: { isPinned: false } });
  pass("Project pinning persists");

  // Real PDF asset export + ownership scoping.
  const pdfRes = await req(`/api/projects/${welcomeId}/assets`, { cookie: cookieA, method: "POST", body: { kind: "pdf" } });
  assert.equal(pdfRes.status, 201, JSON.stringify(pdfRes.json));
  const pdfAsset = pdfRes.json.asset;
  assert.equal(pdfAsset.kind, "pdf");
  const pdfBytes = await req(`/api/projects/${welcomeId}/assets/${pdfAsset.id}`, { cookie: cookieA });
  assert.equal(pdfBytes.status, 200);
  assert.ok(pdfBytes.text.startsWith("%PDF-"), "generated asset is a real PDF");
  assert.ok(pdfBytes.text.trimEnd().endsWith("%%EOF"), "PDF trailer present");
  const pdfForeign = await req(`/api/projects/${welcomeId}/assets/${pdfAsset.id}`, { cookie: cookieB });
  assert.equal(pdfForeign.status, 404);
  pass("PDF asset generates a real document and is owner-scoped");

  // Image generation must refuse honestly without paid authorization/keys (no fake success).
  const imgRes = await req(`/api/projects/${welcomeId}/assets`, { cookie: cookieA, method: "POST", body: { kind: "image", prompt: "a red cube" } });
  assert.ok([403, 503].includes(imgRes.status), `expected honest gate refusal, got ${imgRes.status}`);
  assert.ok(String(imgRes.json?.error || "").length > 10, "refusal explains required configuration");
  pass("Image generation gates on paid authorization instead of fabricating results");

  // Verify PostgreSQL RLS enforces tenant isolation under least-privilege role.
  // Expected counts from the superuser view (self-consistent regardless of
  // how many projects earlier checks created).
  const expectedRows = await pool.query(`SELECT user_id, count(*)::int AS c FROM public.projects WHERE user_id IN ('${userAId}', '${userBId}') GROUP BY user_id`);
  const expectedFor = (uid) => expectedRows.rows.find((r) => r.user_id === uid)?.c ?? 0;
  // Single multi-statement query: atomic through the pg driver and through
  // socket-based dev databases (PGlite) that serialize per-connection sessions.
  // Retried a few times because the shared-session dev server can interleave
  // app-pool queries into the harness transaction; real PostgreSQL isolates
  // each connection and does not exhibit this.
  let rlsOut = "";
  for (let attempt = 0; attempt < 3; attempt++) {
    const rlsResult = await pool.query(
      `BEGIN; SET LOCAL ROLE nexly_app; SELECT set_config('app.user_id', '${userAId}', true); SELECT count(*)::int AS c FROM public.projects; SELECT set_config('app.user_id', '${userBId}', true); SELECT count(*)::int AS c FROM public.projects; ROLLBACK;`
    );
    const countResults = rlsResult.filter((r) => Array.isArray(r.rows) && r.rows[0] && "c" in r.rows[0]);
    rlsOut = `A=${countResults[0]?.rows[0].c} B=${countResults[1]?.rows[0].c}`;
    if (rlsOut === `A=${expectedFor(userAId)} B=${expectedFor(userBId)}`) break;
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  assert.match(rlsOut, new RegExp(`A=${expectedFor(userAId)} B=${expectedFor(userBId)}`));
  pass("PostgreSQL RLS policies isolate projects under nexly_app role");

  console.log(`\n${results.length} end-to-end security, agent, build, and database checks passed.`);
} finally {
  try {
    await pool.query("delete from users where email like 'verify-%@nexly.test'");
    console.log("Cleaned up verification accounts.");
  } catch { /* cleanup best-effort */ }
  await pool.end().catch(() => {});
}
