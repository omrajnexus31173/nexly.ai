import { requireApiUser } from "@/lib/auth";
import { runProjectBuild, persistBuildResult } from "@/lib/agent/build";
import { createCheckpoint, getOwnedProject } from "@/lib/projects";
import { apiErrorResponse, rateLimit } from "@/lib/security";

// Builds bundle with esbuild in-process; allow extended execution on serverless.
export const maxDuration = 300;
export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireApiUser();
    const { id } = await context.params;
    const project = await getOwnedProject(user.id, id);
    const limit = rateLimit(`build:${user.id}`, 25, 300_000);
    if (!limit.allowed) return Response.json({ error: `Build rate limit reached. Retry in ${limit.retryAfter}s` }, { status: 429 });
    let checkpointId: string | null = null;
    try {
      const body = await request.json();
      if (body?.checkpoint) {
        const checkpoint = await createCheckpoint(user.id, id, "Before manual build", project.lastBuildStatus);
        checkpointId = checkpoint.id;
      }
    } catch { /* empty body */ }
    const result = await runProjectBuild(project);
    const persisted = await persistBuildResult(user.id, id, result);
    return Response.json({ result: { ...result, previewHtml: undefined }, project: persisted.project, checkpointId });
  } catch (error) { return apiErrorResponse(error); }
}
