import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { integrations } from "@/db/schema";
import { requireApiUser } from "@/lib/auth";
import { connectGithubWithToken, getGithubIntegration, isGithubOauthConfigured, listGithubRepositories } from "@/lib/integrations/github";
import { apiErrorResponse, recordAudit } from "@/lib/security";

export async function GET(request: Request) {
  try {
    const user = await requireApiUser();
    const integration = await getGithubIntegration(user.id);
    const withRepos = new URL(request.url).searchParams.get("repos") === "1";
    const repoData = withRepos && integration ? await listGithubRepositories(user.id) : null;
    return Response.json({ connected: Boolean(integration), username: integration?.username || null, oauthConfigured: isGithubOauthConfigured(), repositories: repoData?.repositories || [] });
  } catch (error) { return apiErrorResponse(error); }
}

export async function POST(request: Request) {
  try {
    const user = await requireApiUser();
    const { token } = await request.json();
    if (typeof token !== "string" || token.trim().length < 12) return Response.json({ error: "Provide a valid GitHub personal access token." }, { status: 400 });
    const profile = await connectGithubWithToken(user.id, token.trim());
    return Response.json({ connected: true, username: profile.login });
  } catch (error) { return apiErrorResponse(error); }
}

export async function DELETE() {
  try {
    const user = await requireApiUser();
    await db.delete(integrations).where(and(eq(integrations.userId, user.id), eq(integrations.provider, "github")));
    await recordAudit(user.id, null, "github.disconnected", {});
    return Response.json({ ok: true });
  } catch (error) { return apiErrorResponse(error); }
}
