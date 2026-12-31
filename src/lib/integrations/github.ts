import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { integrations, projects, type Project } from "@/db/schema";
import { getOwnedProject, saveFileMap } from "@/lib/projects";
import { createCheckpoint } from "@/lib/projects";
import { createOAuthState, decryptSecret, encryptSecret, HttpError, recordAudit, safeProjectPath } from "@/lib/security";

export async function getGithubIntegration(userId: string) {
  const [row] = await db.select().from(integrations).where(and(eq(integrations.userId, userId), eq(integrations.provider, "github"))).limit(1);
  return row || null;
}

function getGithubOauthConfig() {
  return { clientId: process.env.GITHUB_CLIENT_ID, clientSecret: process.env.GITHUB_CLIENT_SECRET };
}

export function isGithubOauthConfigured() {
  return Boolean(getGithubOauthConfig().clientId && getGithubOauthConfig().clientSecret);
}

export function getGithubAuthorizeUrl(userId: string) {
  const { clientId } = getGithubOauthConfig();
  if (!clientId) throw new HttpError("GitHub OAuth is not configured on this server. Connect using a personal access token instead.", 503);
  const redirectUri = `${process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000"}/api/integrations/github/callback`;
  const state = createOAuthState("github", userId);
  return `https://github.com/login/oauth/authorize?client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent(redirectUri)}&scope=repo+read:user&state=${encodeURIComponent(state)}`;
}

export async function connectGithubWithToken(userId: string, token: string) {
  const apiBase = (process.env.NEXLY_GITHUB_API_URL || "https://api.github.com").replace(/\/+$/, "");
  const response = await fetch(`${apiBase}/user`, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "User-Agent": "NEXLY-AI" },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new HttpError("GitHub token validation failed (HTTP " + response.status + "). Check the token and try again.", 400);
  const profile = await response.json() as { id: number; login: string; avatar_url?: string };
  await db.insert(integrations).values({
    userId,
    provider: "github",
    accessTokenEncrypted: encryptSecret(token),
    externalAccountId: String(profile.id),
    username: profile.login,
    metadata: { avatarUrl: profile.avatar_url || null, authMode: "token" },
  }).onConflictDoUpdate({
    target: [integrations.userId, integrations.provider],
    set: { accessTokenEncrypted: encryptSecret(token), externalAccountId: String(profile.id), username: profile.login, updatedAt: new Date(), metadata: { avatarUrl: profile.avatar_url || null, authMode: "token" } },
  });
  await recordAudit(userId, null, "github.connected", { username: profile.login });
  return { login: profile.login, id: profile.id };
}

export async function completeGithubOauth(userId: string, code: string) {
  const { clientId, clientSecret } = getGithubOauthConfig();
  if (!clientId || !clientSecret) throw new HttpError("GitHub OAuth credentials are missing", 503);
  const redirectUri = `${process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000"}/api/integrations/github/callback`;
  const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, code, redirect_uri: redirectUri }),
    signal: AbortSignal.timeout(15_000),
  });
  const data = await tokenRes.json();
  if (!data.access_token) throw new HttpError(data.error_description || "GitHub OAuth token exchange failed", 502);
  const profile = await connectGithubWithToken(userId, data.access_token);
  const [integration] = await db.select().from(integrations).where(and(eq(integrations.userId, userId), eq(integrations.provider, "github"))).limit(1);
  if (integration) await db.update(integrations).set({ metadata: { avatarUrl: profile.id ? null : null, authMode: "oauth" } }).where(eq(integrations.id, integration.id));
  return profile;
}

async function githubFetch<T = Record<string, unknown>>(userId: string, endpoint: string, init: RequestInit = {}): Promise<T> {
  const integration = await getGithubIntegration(userId);
  if (!integration) throw new HttpError("GitHub is not connected. Add a token in Settings or connect OAuth.", 400);
  const apiBase = (process.env.NEXLY_GITHUB_API_URL || "https://api.github.com").replace(/\/+$/, "");
  const response = await fetch(`${apiBase}${endpoint}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${decryptSecret(integration.accessTokenEncrypted)}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "NEXLY-AI",
      "Content-Type": "application/json",
      ...(init.headers || {}),
    },
    signal: AbortSignal.timeout(25_000),
  });
  const text = await response.text();
  let data: Record<string, unknown> = {};
  try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 400) }; }
  if (!response.ok) throw new HttpError(`GitHub API HTTP ${response.status}: ${String(data.message || text).slice(0, 240)}`, 502);
  return data as T;
}

export async function listGithubRepositories(userId: string) {
  const row = await getGithubIntegration(userId);
  if (!row) return { connected: false, repositories: [] };
  const data = await githubFetch(userId, "/user/repos?per_page=50&sort=updated&affiliation=owner,collaborator") as unknown as Array<{ id: number; name: string; full_name: string; html_url: string; private: boolean; default_branch: string; updated_at: string }>;
  return { connected: true, username: row.username, repositories: data.map((r) => ({ id: r.id, name: r.name, fullName: r.full_name, htmlUrl: r.html_url, private: r.private, defaultBranch: r.default_branch, updatedAt: r.updated_at })) };
}

export async function createGithubRepository(userId: string, projectId: string, authorized: boolean, options: { name?: string; isPrivate?: boolean } = {}) {
  if (!authorized) throw new HttpError("Explicit authorization is required to create a GitHub repository.", 400);
  const project = await getOwnedProject(userId, projectId);
  if (project.repositoryFullName) throw new HttpError(`Project is already linked to ${project.repositoryFullName}`, 409);
  const desiredName = (options.name || project.name).toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || `nexly-${project.id.slice(0, 8)}`;
  const created = await githubFetch(userId, "/user/repos", { method: "POST", body: JSON.stringify({ name: desiredName, private: options.isPrivate ?? true, auto_init: false, description: project.description.slice(0, 300) }) }) as { id: number; name: string; full_name: string; html_url: string; default_branch?: string };
  await db.update(projects).set({ repositoryId: String(created.id), repositoryFullName: created.full_name, repositoryUrl: created.html_url, repositoryDefaultBranch: created.default_branch || "main", updatedAt: new Date() }).where(and(eq(projects.id, projectId), eq(projects.userId, userId)));
  await recordAudit(userId, projectId, "github.repository_created", { fullName: created.full_name, repoId: created.id });
  return { id: created.id, name: created.name, fullName: created.full_name, htmlUrl: created.html_url, defaultBranch: created.default_branch || "main" };
}

export async function linkExistingGithubRepository(userId: string, projectId: string, fullName: string, authorized: boolean) {
  if (!authorized) throw new HttpError("Explicit authorization is required to link an existing repository.", 400);
  const project = await getOwnedProject(userId, projectId);
  const repo = await githubFetch(userId, `/repos/${encodeURIComponent(fullName)}`) as { id: number; full_name: string; html_url: string; default_branch: string };
  await db.update(projects).set({ repositoryId: String(repo.id), repositoryFullName: repo.full_name, repositoryUrl: repo.html_url, repositoryDefaultBranch: repo.default_branch || "main", updatedAt: new Date() }).where(and(eq(projects.id, projectId), eq(projects.userId, userId)));
  await recordAudit(userId, projectId, "github.repository_linked", { fullName: repo.full_name, previousRepo: project.repositoryFullName });
  return { id: repo.id, fullName: repo.full_name, htmlUrl: repo.html_url, defaultBranch: repo.default_branch || "main" };
}

export async function syncGithubRepository(userId: string, projectId: string, options: { authorized: boolean; message?: string; branch?: string }) {
  if (!options.authorized) throw new HttpError("Explicit authorization is required before committing generated code to GitHub.", 400);
  const project: Project = await getOwnedProject(userId, projectId);
  if (!project.repositoryFullName) throw new HttpError("Create or link a GitHub repository first.", 400);
  const branch = (options.branch || project.repositoryDefaultBranch || "main").replace(/[^a-zA-Z0-9._/-]/g, "");
  if (!branch) throw new HttpError("Invalid branch name", 400);
  const { getProjectFiles } = await import("@/lib/projects");
  const projectFiles = (await getProjectFiles(projectId)).filter((f) => Boolean(safeProjectPath(f.path)));
  if (!projectFiles.length) throw new HttpError("Project has no source files to commit.", 400);
  let parentCommit: { sha: string; tree: { sha: string } } | null = null;
  try {
    const ref = await githubFetch(userId, `/repos/${project.repositoryFullName}/git/ref/heads/${encodeURIComponent(branch)}`) as { object: { sha: string } };
    const commit = await githubFetch(userId, `/repos/${project.repositoryFullName}/git/commits/${ref.object.sha}`) as { sha: string; tree: { sha: string } };
    parentCommit = commit;
  } catch { /* empty repo or missing branch */ }
  const treeItems: Array<{ path: string; mode: string; type: string; sha: string }> = [];
  for (const file of projectFiles) {
    const blob = await githubFetch(userId, `/repos/${project.repositoryFullName}/git/blobs`, {
      method: "POST",
      body: JSON.stringify({ content: Buffer.from(file.content, "utf8").toString("base64"), encoding: "base64" }),
    }) as { sha: string };
    treeItems.push({ path: file.path, mode: "100644", type: "blob", sha: blob.sha });
  }
  const tree = await githubFetch(userId, `/repos/${project.repositoryFullName}/git/trees`, {
    method: "POST",
    body: JSON.stringify({ base_tree: parentCommit?.tree.sha, tree: treeItems }),
  }) as { sha: string };
  const commit = await githubFetch(userId, `/repos/${project.repositoryFullName}/git/commits`, {
    method: "POST",
    body: JSON.stringify({ message: options.message?.slice(0, 200) || `NEXLY sync: update ${project.name}`, tree: tree.sha, parents: parentCommit ? [parentCommit.sha] : [] }),
  }) as { sha: string };
  try {
    await githubFetch(userId, `/repos/${project.repositoryFullName}/git/refs/heads/${encodeURIComponent(branch)}`, { method: "PATCH", body: JSON.stringify({ sha: commit.sha, force: false }) });
  } catch {
    await githubFetch(userId, `/repos/${project.repositoryFullName}/git/refs`, { method: "POST", body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: commit.sha }) });
  }
  await db.update(projects).set({ lastCommitSha: commit.sha, repositoryDefaultBranch: branch, updatedAt: new Date() }).where(and(eq(projects.id, projectId), eq(projects.userId, userId)));
  await recordAudit(userId, projectId, "github.synced", { fullName: project.repositoryFullName, branch, sha: commit.sha, files: projectFiles.length });
  return { sha: commit.sha, branch, filesSynced: projectFiles.length, htmlUrl: project.repositoryUrl };
}

export async function listGithubBranchesAndCommits(userId: string, projectId: string) {
  const project = await getOwnedProject(userId, projectId);
  if (!project.repositoryFullName) return { connected: false, branches: [], commits: [] };
  const [branches, commits] = await Promise.all([
    githubFetch<Array<{ name: string; commit: { sha: string } }>>(userId, `/repos/${project.repositoryFullName}/branches?per_page=30`),
    githubFetch<Array<{ sha: string; commit: { message: string; author: { date: string; name: string } }; html_url: string }>>(userId, `/repos/${project.repositoryFullName}/commits?per_page=20&sha=${encodeURIComponent(project.repositoryDefaultBranch || "main")}`),
  ]);
  return { connected: true, branches: branches.map((b) => ({ name: b.name, sha: b.commit.sha })), commits: commits.map((c) => ({ sha: c.sha, message: c.commit.message, date: c.commit.author.date, author: c.commit.author.name, url: c.html_url })) };
}

export async function createGithubBranch(userId: string, projectId: string, branchName: string) {
  const project = await getOwnedProject(userId, projectId);
  if (!project.repositoryFullName) throw new HttpError("Repository not linked", 400);
  const clean = branchName.trim().replace(/[^a-zA-Z0-9._/-]/g, "-");
  const ref = await githubFetch(userId, `/repos/${project.repositoryFullName}/git/ref/heads/${encodeURIComponent(project.repositoryDefaultBranch || "main")}`) as { object: { sha: string } };
  const created = await githubFetch(userId, `/repos/${project.repositoryFullName}/git/refs`, { method: "POST", body: JSON.stringify({ ref: `refs/heads/${clean}`, sha: ref.object.sha }) }) as { ref: string; object: { sha: string } };
  await recordAudit(userId, projectId, "github.branch_created", { branch: clean });
  return { name: clean, sha: created.object.sha };
}

export async function pullGithubFiles(userId: string, projectId: string, authorized: boolean, branch?: string) {
  if (!authorized) throw new HttpError("Explicit authorization is required before pulling repository files into NEXLY.", 400);
  const project = await getOwnedProject(userId, projectId);
  if (!project.repositoryFullName) throw new HttpError("Repository not linked", 400);
  const targetBranch = branch || project.repositoryDefaultBranch || "main";
  const ref = await githubFetch(userId, `/repos/${project.repositoryFullName}/git/ref/heads/${encodeURIComponent(targetBranch)}`) as { object: { sha: string } };
  const tree = await githubFetch(userId, `/repos/${project.repositoryFullName}/git/trees/${ref.object.sha}?recursive=1`) as { tree: Array<{ path: string; type: string; sha: string }> };
  await createCheckpoint(userId, projectId, `Before GitHub pull from ${project.repositoryFullName}`, project.lastBuildStatus);
  const pulled: Record<string, string> = {};
  for (const entry of tree.tree || []) {
    const safe = safeProjectPath(entry.path);
    if (entry.type !== "blob" || !safe || /^(\.git|node_modules|\.next)/.test(entry.path)) continue;
    const blob = await githubFetch(userId, `/repos/${project.repositoryFullName}/git/blobs/${entry.sha}`) as { content: string; encoding: string };
    pulled[safe] = blob.encoding === "base64" ? Buffer.from(blob.content, "base64").toString("utf8") : blob.content;
  }
  if (!Object.keys(pulled).length) throw new HttpError("No safe source files found in repository", 400);
  await saveFileMap(projectId, pulled);
  await recordAudit(userId, projectId, "github.pulled", { fullName: project.repositoryFullName, branch: targetBranch, files: Object.keys(pulled).length });
  return { filesPulled: Object.keys(pulled).length, paths: Object.keys(pulled) };
}
