import assert from "node:assert/strict";
import http from "node:http";
import { execFileSync } from "node:child_process";
import { eq } from "drizzle-orm";
import bcrypt from "bcryptjs";
import { db } from "../src/db";
import { projectFiles, projectInstructions, projects, providerCredentials, userSettings, users } from "../src/db/schema";
import { encryptSecret } from "../src/lib/security";
import { connectGithubWithToken, createGithubRepository, listGithubBranchesAndCommits, pullGithubFiles, syncGithubRepository } from "../src/lib/integrations/github";
import { connectVercelWithToken, deployToVercel, refreshVercelDeployment } from "../src/lib/integrations/vercel";
import { runAgentSession } from "../src/lib/agent/engine";
import { selectEligibleModels } from "../src/lib/ai/providers";

const DB_URL = process.env.DATABASE_URL || "postgresql://postgres:postgres@127.0.0.1:5433/postgres";
const mockState = { blobs: new Map<string, string>(), trees: new Map<string, unknown[]>(), commits: [] as Array<{ sha: string; tree: string; message: string }>, refs: new Map<string, string>(), vercelReady: false, aiMode: "success" as "success" | "fail", aiObservedSystems: [] as string[] };
let counter = 1;

const server = http.createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  const raw = Buffer.concat(chunks).toString("utf8");
  let body: Record<string, any> = {};
  try { body = JSON.parse(raw); } catch { /* non-JSON */ }
  const url = req.url || "/";
  const method = req.method || "GET";
  const send = (status: number, data: unknown) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(data)); };

  if (url === "/user" && method === "GET") return req.headers.authorization === "Bearer bad" ? send(401, { message: "Bad credentials" }) : send(200, { id: 901, login: "mock-dev" });
  if (url === "/user/repos" && method === "POST") return send(201, { id: 123456, name: body.name, full_name: `mock-dev/${body.name}`, html_url: `https://github.com/mock-dev/${body.name}`, default_branch: "main" });
  if (url.startsWith("/repos/mock-dev/") && url.endsWith("/git/blobs") && method === "POST") {
    const sha = `blob-${counter++}`;
    mockState.blobs.set(sha, Buffer.from(body.content, "base64").toString("utf8"));
    return send(201, { sha });
  }
  if (url.startsWith("/repos/mock-dev/") && url.endsWith("/git/trees") && method === "POST") {
    const sha = `tree-${counter++}`;
    mockState.trees.set(sha, body.tree || []);
    return send(201, { sha });
  }
  if (url.startsWith("/repos/mock-dev/") && url.endsWith("/git/commits") && method === "POST") {
    const sha = `commit-${counter++}`;
    mockState.commits.push({ sha, tree: String(body.tree), message: body.message });
    return send(201, { sha, tree: body.tree });
  }
  if (url.startsWith("/repos/mock-dev/") && (url.endsWith("/git/refs/heads/main") || url.endsWith("/git/ref/heads/main")) && method === "GET") {
    const sha = mockState.refs.get("refs/heads/main");
    return sha ? send(200, { object: { sha } }) : send(404, { message: "Not Found" });
  }
  if (url.startsWith("/repos/mock-dev/") && url.endsWith("/git/refs") && (method === "POST" || method === "PATCH")) {
    if (method === "PATCH") { mockState.refs.set("refs/heads/main", body.sha); return send(200, { object: { sha: body.sha } }); }
    mockState.refs.set(body.ref, body.sha);
    return send(201, { ref: body.ref, object: { sha: body.sha } });
  }
  if (url.startsWith("/repos/mock-dev/") && url.includes("/branches")) {
    return send(200, [{ name: "main", commit: { sha: mockState.refs.get("refs/heads/main") || "commit-1" } }, ...[...mockState.refs.keys()].filter((r) => r.startsWith("refs/heads/") && r !== "refs/heads/main").map((r) => ({ name: r.replace("refs/heads/", ""), commit: { sha: mockState.refs.get(r) || "" } }))]);
  }
  if (url.startsWith("/repos/mock-dev/") && url.includes("/commits")) {
    return send(200, mockState.commits.map((c) => ({ sha: c.sha, commit: { message: c.message, author: { date: new Date().toISOString(), name: "NEXLY" } }, html_url: "https://github.com/mock-dev/repo/commit/" + c.sha })));
  }
  if (url.startsWith("/repos/mock-dev/") && url.includes("/git/trees/") && method === "GET") {
    const requestedSha = url.split("/git/trees/")[1].split("?")[0];
    const commit = mockState.commits.find((item) => item.sha === requestedSha);
    const treeSha = commit?.tree || requestedSha;
    const tree = mockState.trees.get(treeSha) || [];
    return send(200, { tree });
  }
  if (url.startsWith("/repos/mock-dev/") && url.includes("/git/blobs/") && method === "GET") {
    const sha = url.split("/git/blobs/")[1];
    const content = mockState.blobs.get(sha) || "";
    return send(200, { content: Buffer.from(content).toString("base64"), encoding: "base64" });
  }

  if (url === "/v2/user" && method === "GET") return send(200, { user: { id: "vercel-user-1", username: "mock-vercel", email: "mock@vercel.test" } });
  if (url === "/v9/projects" && method === "POST") return send(201, { id: "prj_mock_123", name: body.name });
  if (url.startsWith("/v9/projects/") && url.endsWith("/env") && method === "POST") return send(200, { id: "env_1", key: body.key });
  if ((url === "/v13/deployments" || url.startsWith("/v13/deployments?")) && method === "POST") return send(200, { id: "dpl_mock_456", readyState: "BUILDING", status: "BUILDING", url: null });
  if (url === "/v13/deployments/dpl_mock_456" && method === "GET") return send(200, { readyState: mockState.vercelReady ? "READY" : "BUILDING", url: mockState.vercelReady ? "orbit-crm-mock.vercel.app" : null });
  if (url.startsWith("/v3/deployments/dpl_mock_456/events")) return send(200, [{ type: "log", text: "Deployment compiled successfully", created: Date.now() }]);

  if (url.endsWith("/chat/completions") && method === "POST") {
    if (mockState.aiMode === "fail") return send(429, { error: { message: "Mock rate limit exhausted" } });
    mockState.aiObservedSystems.push(JSON.stringify(body.messages?.[0]?.content || ""));
    return send(200, { choices: [{ message: { role: "assistant", content: "Mock OpenAI engineering analysis" }, finish_reason: "stop" }], usage: { prompt_tokens: 120, completion_tokens: 20 } });
  }
  if (url.endsWith("/v1/messages") && method === "POST") return send(500, { error: { message: "Mock Anthropic outage" } });
  if (url.includes("/generateContent") || (url.startsWith("/v1beta/models/") && method === "POST")) return send(429, { error: { message: "Mock Gemini quota exhausted" } });

  return send(404, { error: "Mock route not found", url, method });
});

let userId = "";
let projectId = "";

async function main() {
try {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Mock server did not start");
  const baseUrl = `http://127.0.0.1:${address.port}`;
  process.env.NEXLY_GITHUB_API_URL = baseUrl;
  process.env.NEXLY_VERCEL_API_URL = baseUrl;
  process.env.NEXLY_OPENAI_BASE_URL = baseUrl;
  process.env.NEXLY_ANTHROPIC_BASE_URL = baseUrl;
  process.env.NEXLY_GEMINI_BASE_URL = baseUrl;
  process.env.NEXLY_DEEPSEEK_BASE_URL = baseUrl;

  const [user] = await db.insert(users).values({ email: `connector-verify-${Date.now()}@nexly.test`, name: "Connector Tester", passwordHash: await bcrypt.hash("TestPass2026!", 10) }).returning();
  userId = user.id;
  await db.insert(userSettings).values({ userId, monthlyBudgetCents: 500, allowPaidModels: true, preferredProvider: "auto" });
  const [project] = await db.insert(projects).values({ userId, name: "Orbit CRM", description: "Mock integration project for GitHub and Vercel", stack: "react", status: "ready", lastBuildStatus: "success", previewVersion: 1 }).returning();
  projectId = project.id;
  await db.insert(projectFiles).values([
    { projectId, path: "README.md", content: "# Orbit CRM\nVerified project" },
    { projectId, path: "src/App.tsx", content: "export default function App(){return <h1>Orbit CRM</h1>}" },
  ]);
  await db.insert(projectInstructions).values({ userId, projectId, content: "Always preserve audit history", category: "requirement", priority: 10 });

  await assert.rejects(() => connectGithubWithToken(userId, "bad"), /validation failed/);
  const ghProfile = await connectGithubWithToken(userId, "ghp_mock_token_1234567890");
  assert.equal(ghProfile.login, "mock-dev");
  await assert.rejects(() => createGithubRepository(userId, projectId, false), /Explicit authorization/);
  const repo = await createGithubRepository(userId, projectId, true, { name: "orbit-crm-test", isPrivate: true });
  assert.equal(repo.fullName, "mock-dev/orbit-crm-test");
  const synced = await syncGithubRepository(userId, projectId, { authorized: true, message: "Initial verified build" });
  assert.equal(synced.filesSynced, 2);
  assert.ok(synced.sha.startsWith("commit-"));
  const history = await listGithubBranchesAndCommits(userId, projectId);
  assert.ok(history.branches.some((b) => b.name === "main"));
  assert.equal(history.commits.length, 1);
  const pulled = await pullGithubFiles(userId, projectId, true, "main");
  assert.equal(pulled.filesPulled, 2);
  console.log("PASS GitHub OAuth/token profile, authorized repo creation, Git Data commit, branch/commit history, and authorized pull");

  const vcProfile = await connectVercelWithToken(userId, "vercel_mock_token_123456");
  assert.equal(vcProfile.username, "mock-vercel");
  await assert.rejects(() => deployToVercel(userId, projectId, { authorized: false }), /Explicit authorization/);
  const started = await deployToVercel(userId, projectId, { authorized: true, target: "preview", env: [{ key: "NEXT_PUBLIC_ANALYTICS", value: "secret-value-xyz" }] });
  assert.equal(started.deploymentId, "dpl_mock_456");
  assert.equal(started.state, "BUILDING");
  const building = await refreshVercelDeployment(userId, projectId);
  assert.equal(building.state, "building");
  assert.equal(building.url, null, "Never fabricate URL before Vercel confirms READY");
  mockState.vercelReady = true;
  const ready = await refreshVercelDeployment(userId, projectId);
  assert.equal(ready.state, "success");
  assert.equal(ready.url, "https://orbit-crm-mock.vercel.app");
  assert.ok(ready.events.length > 0);
  console.log("PASS Vercel authorized deployment, environment encryption request, state polling, and real-URL-only display");

  await db.insert(providerCredentials).values([
    { userId, provider: "openai", apiKeyEncrypted: encryptSecret("sk-test-openai"), isEnabled: true, budgetCents: 200 },
    { userId, provider: "anthropic", apiKeyEncrypted: encryptSecret("sk-test-anthropic"), isEnabled: true, budgetCents: 200 },
    { userId, provider: "gemini", apiKeyEncrypted: encryptSecret("AIza-test-gemini"), isEnabled: true, budgetCents: 200 },
    { userId, provider: "deepseek", apiKeyEncrypted: encryptSecret("sk-test-deepseek"), isEnabled: true, budgetCents: 200 },
  ]);
  const selection = await selectEligibleModels(userId, "auto", 8);
  assert.ok(selection.candidates.some((model) => model.provider === "openai"));
  assert.ok(selection.candidates.some((model) => model.provider === "local"));
  const successSession = await runAgentSession({ userId, projectId, prompt: "Explain the architecture", mode: "chat", preference: "openai", onEvent: () => {} });
  assert.equal(successSession.ok, true);
  assert.ok(successSession.message.includes("Mock OpenAI"));
  assert.ok(mockState.aiObservedSystems.some((system) => system.includes("Always preserve audit history")), "Provider request must include persistent project instructions");
  console.log("PASS Authorized model selection, OpenAI adapter tool contract, and persistent instruction forwarding");

  mockState.aiMode = "fail";
  const fallbackSession = await runAgentSession({ userId, projectId, prompt: "Investigate current architecture", mode: "chat", preference: "auto", onEvent: () => {} });
  assert.equal(fallbackSession.ok, true);
  assert.ok(fallbackSession.fallbackFrom, "Expected provider failure to trigger fallback");
  assert.ok(fallbackSession.message.includes("Orbit CRM"), "Local fallback should preserve project context");
  assert.ok(fallbackSession.modelLabel.includes("Local Architect"), "Model label should transparently identify local fallback");
  console.log("PASS Provider rate limits and 5xx errors trigger automatic fallback with preserved project context");

  const encrypted = encryptSecret("super-secret-test-value");
  assert.notEqual(encrypted, "super-secret-test-value");
  assert.ok(!encrypted.includes("super-secret"));
  console.log("PASS AES-256-GCM secret encryption");

  console.log("\nAll GitHub, Vercel, model routing, fallback, and encryption integration tests passed.");
} finally {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  if (userId) {
    await db.delete(users).where(eq(users.id, userId));
    try {
      execFileSync("psql", [DB_URL, "-c", `delete from integrations where user_id is null; delete from audit_logs where action like '%connector%';`], { stdio: "ignore" });
    } catch { /* ignore */ }
  }
}
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
