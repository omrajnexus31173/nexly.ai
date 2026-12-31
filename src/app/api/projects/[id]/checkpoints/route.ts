import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { projectCheckpoints } from "@/db/schema";
import { requireApiUser } from "@/lib/auth";
import { createCheckpoint, getOwnedProject, restoreCheckpoint } from "@/lib/projects";
import { apiErrorResponse } from "@/lib/security";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireApiUser();
    const { id } = await context.params;
    await getOwnedProject(user.id, id);
    const rows = await db.select().from(projectCheckpoints).where(eq(projectCheckpoints.projectId, id)).orderBy(desc(projectCheckpoints.createdAt));
    return Response.json({ checkpoints: rows.map((c) => ({ id: c.id, label: c.label, createdAt: c.createdAt, fileCount: Array.isArray(c.filesSnapshot) ? c.filesSnapshot.length : 0 })) });
  } catch (error) { return apiErrorResponse(error); }
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireApiUser();
    const { id } = await context.params;
    const project = await getOwnedProject(user.id, id);
    const body = await request.json();
    if (body.action === "restore") {
      const checkpoint = await restoreCheckpoint(user.id, id, body.checkpointId);
      return Response.json({ ok: true, restored: checkpoint.id });
    }
    const checkpoint = await createCheckpoint(user.id, id, String(body.label || "Manual checkpoint").slice(0, 100), project.lastBuildStatus);
    return Response.json({ checkpoint: { id: checkpoint.id, label: checkpoint.label, createdAt: checkpoint.createdAt, fileCount: checkpoint.filesSnapshot.length } });
  } catch (error) { return apiErrorResponse(error); }
}
