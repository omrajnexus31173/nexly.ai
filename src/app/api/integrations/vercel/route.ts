import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { integrations } from "@/db/schema";
import { requireApiUser } from "@/lib/auth";
import { connectVercelWithToken, getVercelIntegration, isVercelOauthConfigured, listVercelProjects } from "@/lib/integrations/vercel";
import { apiErrorResponse, recordAudit } from "@/lib/security";

export async function GET(request: Request) {
  try {
    const user = await requireApiUser();
    const integration = await getVercelIntegration(user.id);
    const withProjects = new URL(request.url).searchParams.get("projects") === "1";
    const projectData = withProjects && integration ? await listVercelProjects(user.id) : null;
    return Response.json({ connected: Boolean(integration), username: integration?.username || null, oauthConfigured: isVercelOauthConfigured(), projects: projectData?.projects || [] });
  } catch (error) { return apiErrorResponse(error); }
}

export async function POST(request: Request) {
  try {
    const user = await requireApiUser();
    const { token } = await request.json();
    if (typeof token !== "string" || token.trim().length < 12) return Response.json({ error: "Provide a valid Vercel access token." }, { status: 400 });
    const profile = await connectVercelWithToken(user.id, token.trim());
    return Response.json({ connected: true, username: profile.username });
  } catch (error) { return apiErrorResponse(error); }
}

export async function DELETE() {
  try {
    const user = await requireApiUser();
    await db.delete(integrations).where(and(eq(integrations.userId, user.id), eq(integrations.provider, "vercel")));
    await recordAudit(user.id, null, "vercel.disconnected", {});
    return Response.json({ ok: true });
  } catch (error) { return apiErrorResponse(error); }
}
