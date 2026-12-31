import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { integrations, projects } from "@/db/schema";
import { getOwnedProject } from "@/lib/projects";
import { createOAuthState, decryptSecret, encryptSecret, HttpError, recordAudit } from "@/lib/security";

export async function getVercelIntegration(userId: string) {
  const [row] = await db.select().from(integrations).where(and(eq(integrations.userId, userId), eq(integrations.provider, "vercel"))).limit(1);
  return row || null;
}

function vercelOauthConfig() {
  return { clientId: process.env.VERCEL_CLIENT_ID, clientSecret: process.env.VERCEL_CLIENT_SECRET };
}

export function isVercelOauthConfigured() {
  const { clientId, clientSecret } = vercelOauthConfig();
  return Boolean(clientId && clientSecret);
}

export function getVercelAuthorizeUrl(userId: string) {
  const { clientId } = vercelOauthConfig();
  if (!clientId) throw new HttpError("Vercel OAuth is not configured on this server. Connect using an access token in Settings.", 503);
  const redirectUri = `${process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000"}/api/integrations/vercel/callback`;
  const state = createOAuthState("vercel", userId);
  return `https://vercel.com/oauth/authorize?client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent(redirectUri)}&state=${encodeURIComponent(state)}&scope=conversations list_deployments create_deployments create_projects read_write`;
}

export async function connectVercelWithToken(userId: string, token: string) {
  const apiBase = (process.env.NEXLY_VERCEL_API_URL || "https://api.vercel.com").replace(/\/+$/, "");
  const response = await fetch(`${apiBase}/v2/user`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new HttpError("Vercel token validation failed (HTTP " + response.status + "). Check the token and try again.", 400);
  const profile = await response.json() as { user?: { id: string; username: string; email?: string; name?: string }; id?: string; username?: string; email?: string };
  const user = profile.user || { id: profile.id, username: profile.username, email: profile.email };
  await db.insert(integrations).values({
    userId,
    provider: "vercel",
    accessTokenEncrypted: encryptSecret(token),
    externalAccountId: user.id || null,
    username: user.username || "Vercel user",
    metadata: { email: user.email || null, authMode: "token" },
  }).onConflictDoUpdate({
    target: [integrations.userId, integrations.provider],
    set: { accessTokenEncrypted: encryptSecret(token), externalAccountId: user.id || null, username: user.username || "Vercel user", updatedAt: new Date(), metadata: { email: user.email || null, authMode: "token" } },
  });
  await recordAudit(userId, null, "vercel.connected", { username: user.username });
  return { username: user.username || "Vercel user", id: user.id };
}

export async function completeVercelOauth(userId: string, code: string) {
  const { clientId, clientSecret } = vercelOauthConfig();
  if (!clientId || !clientSecret) throw new HttpError("Vercel OAuth credentials are missing", 503);
  const redirectUri = `${process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000"}/api/integrations/vercel/callback`;
  const response = await fetch("https://api.vercel.com/v2/oauth/access_token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, code, redirect_uri: redirectUri, grant_type: "authorization_code" }),
    signal: AbortSignal.timeout(15_000),
  });
  const data = await response.json() as { access_token?: string; error?: string };
  if (!data.access_token) throw new HttpError(data.error || "Vercel OAuth token exchange failed", 502);
  const result = await connectVercelWithToken(userId, data.access_token);
  const [row] = await db.select().from(integrations).where(and(eq(integrations.userId, userId), eq(integrations.provider, "vercel"))).limit(1);
  if (row) await db.update(integrations).set({ metadata: { ...(row.metadata as Record<string, unknown>), authMode: "oauth" } }).where(eq(integrations.id, row.id));
  return result;
}

async function vercelFetch(userId: string, endpoint: string, init: RequestInit = {}) {
  const integration = await getVercelIntegration(userId);
  if (!integration) throw new HttpError("Vercel is not connected. Add a Vercel access token in Settings.", 400);
  const apiBase = (process.env.NEXLY_VERCEL_API_URL || "https://api.vercel.com").replace(/\/+$/, "");
  const response = await fetch(`${apiBase}${endpoint}`, {
    ...init,
    headers: { Authorization: `Bearer ${decryptSecret(integration.accessTokenEncrypted)}`, "Content-Type": "application/json", ...(init.headers || {}) },
    signal: AbortSignal.timeout(25_000),
  });
  const text = await response.text();
  let data: Record<string, unknown> = {};
  try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 300) }; }
  const errorInfo = data.error as { message?: string } | undefined;
  if (!response.ok) throw new HttpError(`Vercel API HTTP ${response.status}: ${String(errorInfo?.message || data.message || text).slice(0, 260)}`, 502);
  return data;
}

export async function listVercelProjects(userId: string) {
  const row = await getVercelIntegration(userId);
  if (!row) return { connected: false, projects: [] };
  const data = await vercelFetch(userId, "/v9/projects?limit=30") as { projects?: Array<{ id: string; name: string; framework?: string; link?: { repoId?: number; org?: string; repo?: string }; targets?: { production?: { url?: string } } }> };
  return { connected: true, username: row.username, projects: (data.projects || []).map((p) => ({ id: p.id, name: p.name, framework: p.framework, repoId: p.link?.repoId, productionUrl: p.targets?.production?.url ? `https://${p.targets.production.url}` : null })) };
}

export async function deployToVercel(userId: string, projectId: string, options: { authorized: boolean; target?: "preview" | "production"; projectName?: string; env?: Array<{ key: string; value: string }> }) {
  if (!options.authorized) throw new HttpError("Explicit authorization is required before deploying to Vercel.", 400);
  const project = await getOwnedProject(userId, projectId);
  if (project.lastBuildStatus !== "success") throw new HttpError("A verified successful build is required before Vercel deployment.", 400);
  if (!project.repositoryId || !project.repositoryFullName) throw new HttpError("Link a GitHub repository to this project before deploying to Vercel.", 400);
  const repoId = Number(project.repositoryId);
  if (!Number.isFinite(repoId)) throw new HttpError("Invalid GitHub repository ID", 400);
  const projectName = (options.projectName || project.name).toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || `nexly-${project.id.slice(0, 8)}`;
  let vercelProjectId = project.vercelProjectId;
  if (!vercelProjectId) {
    try {
      const created = await vercelFetch(userId, "/v9/projects", {
        method: "POST",
        body: JSON.stringify({ name: projectName, gitRepository: { type: "github", repoId } }),
      }) as { id: string };
      vercelProjectId = created.id;
    } catch (error) {
      const existing = await listVercelProjects(userId);
      const match = existing.projects.find((p) => p.name === projectName || p.repoId === repoId);
      if (!match) throw error;
      vercelProjectId = match.id;
    }
  }
  if (options.env?.length) {
    for (const variable of options.env.slice(0, 12)) {
      if (!/^[A-Za-z_][A-Za-z0-9_]{1,80}$/.test(variable.key)) throw new HttpError(`Invalid environment variable name: ${variable.key}`, 400);
      await vercelFetch(userId, `/v9/projects/${encodeURIComponent(vercelProjectId)}/env`, {
        method: "POST",
        body: JSON.stringify({ key: variable.key, value: variable.value, type: "encrypted", target: options.target === "production" ? ["production"] : ["preview", "development"] }),
      });
    }
  }
  const target = options.target === "production" ? "production" : "preview";
  const deployment = await vercelFetch(userId, "/v13/deployments?forceNew=1&skipAutoDetectionConfirmation=1", {
    method: "POST",
    body: JSON.stringify({ name: projectName, target, gitSource: { type: "github", repoId, ref: project.repositoryDefaultBranch || "main" } }),
  }) as { id: string; uid?: string; url?: string; readyState?: string; status?: string };
  const deploymentId = deployment.id || deployment.uid || "";
  await db.update(projects).set({ vercelProjectId, vercelDeploymentId: deploymentId, deploymentState: "building", deploymentUrl: null, updatedAt: new Date() }).where(and(eq(projects.id, projectId), eq(projects.userId, userId)));
  await recordAudit(userId, projectId, "vercel.deployment_started", { deploymentId, target, projectName });
  return { deploymentId, state: deployment.readyState || deployment.status || "BUILDING", target, projectId: vercelProjectId };
}

export async function refreshVercelDeployment(userId: string, projectId: string) {
  const [project] = await db.select().from(projects).where(and(eq(projects.id, projectId), eq(projects.userId, userId))).limit(1);
  if (!project) throw new HttpError("Project not found", 404);
  if (!project.vercelDeploymentId) return { state: project.deploymentState, url: project.deploymentUrl, events: [] };
  const data = await vercelFetch(userId, `/v13/deployments/${encodeURIComponent(project.vercelDeploymentId)}`) as { readyState?: string; status?: string; url?: string; alias?: string[] };
  const rawState = String(data.readyState || data.status || "UNKNOWN").toUpperCase();
  const state = rawState === "READY" ? "success" : rawState === "ERROR" ? "failed" : "building";
  const liveUrl = state === "success" && (data.url || data.alias?.[0]) ? `https://${data.url || data.alias?.[0]}` : null;
  await db.update(projects).set({ deploymentState: state, deploymentUrl: liveUrl, updatedAt: new Date() }).where(eq(projects.id, projectId));
  let events: Array<{ type: string; text: string; timestamp?: number }> = [];
  try {
    const logData = await vercelFetch(userId, `/v3/deployments/${encodeURIComponent(project.vercelDeploymentId)}/events?limit=80`) as unknown;
    if (Array.isArray(logData)) {
      events = logData.filter((item) => item && typeof item === "object" && "text" in item).slice(0, 80).map((item) => ({ type: String((item as { type?: string }).type || "log"), text: String((item as { text: unknown }).text).slice(0, 300), timestamp: (item as { created?: number }).created }));
    }
  } catch { /* deployment events may not be ready yet */ }
  return { state, url: liveUrl, rawState, events };
}
