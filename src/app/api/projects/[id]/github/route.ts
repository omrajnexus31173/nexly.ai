import { requireApiUser } from "@/lib/auth";
import {
  createGithubBranch,
  createGithubRepository,
  linkExistingGithubRepository,
  listGithubBranchesAndCommits,
  pullGithubFiles,
  syncGithubRepository,
} from "@/lib/integrations/github";
import { apiErrorResponse } from "@/lib/security";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireApiUser();
    const { id } = await context.params;
    return Response.json(await listGithubBranchesAndCommits(user.id, id));
  } catch (error) { return apiErrorResponse(error); }
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireApiUser();
    const { id } = await context.params;
    const body = await request.json();
    const action = String(body.action || "");
    const authorized = body.authorized === true;
    if (action === "create") return Response.json({ repository: await createGithubRepository(user.id, id, authorized, { name: body.name, isPrivate: body.isPrivate !== false }) });
    if (action === "link") {
      if (typeof body.fullName !== "string" || !/^[\w.-]+\/[\w.-]+$/.test(body.fullName)) return Response.json({ error: "Expected owner/repository format" }, { status: 400 });
      return Response.json({ repository: await linkExistingGithubRepository(user.id, id, body.fullName, authorized) });
    }
    if (action === "sync") return Response.json(await syncGithubRepository(user.id, id, { authorized, message: body.message, branch: body.branch }));
    if (action === "branch") {
      if (!authorized) return Response.json({ error: "Authorization required" }, { status: 400 });
      return Response.json({ branch: await createGithubBranch(user.id, id, String(body.branch || "")) });
    }
    if (action === "pull") return Response.json(await pullGithubFiles(user.id, id, authorized, body.branch));
    return Response.json({ error: "Unknown GitHub action" }, { status: 400 });
  } catch (error) { return apiErrorResponse(error); }
}
