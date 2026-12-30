import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { projectFiles } from "@/db/schema";
import { requireApiUser } from "@/lib/auth";
import { createCheckpoint, getOwnedProject, getProjectFiles } from "@/lib/projects";
import { apiErrorResponse, isDestructivePath, safeProjectPath } from "@/lib/security";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireApiUser();
    const { id } = await context.params;
    await getOwnedProject(user.id, id);
    return Response.json({ files: await getProjectFiles(id) });
  } catch (error) { return apiErrorResponse(error); }
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireApiUser();
    const { id } = await context.params;
    const project = await getOwnedProject(user.id, id);
    const body = await request.json();
    const targetPath = safeProjectPath(body.path);
    if (!targetPath) return Response.json({ error: "Unsafe or invalid file path" }, { status: 400 });
    const [existing] = await db.select().from(projectFiles).where(and(eq(projectFiles.projectId, id), eq(projectFiles.path, targetPath))).limit(1);
    if (body.action === "delete") {
      if (!existing) return Response.json({ error: "File not found" }, { status: 404 });
      if (isDestructivePath(targetPath) && !body.confirmDestructive) return Response.json({ error: `Deleting ${targetPath} requires explicit confirmation.` }, { status: 400 });
      await createCheckpoint(user.id, id, `Before deleting ${targetPath}`, project.lastBuildStatus);
      await db.delete(projectFiles).where(eq(projectFiles.id, existing.id));
      return Response.json({ ok: true, deleted: targetPath, files: await getProjectFiles(id) });
    }
    if (typeof body.content !== "string" || body.content.length > 250_000) return Response.json({ error: "File content must be a string under 250 KB" }, { status: 400 });
    if (existing) {
      if (existing.content !== body.content) await createCheckpoint(user.id, id, `Before editing ${targetPath}`, project.lastBuildStatus);
      const [updated] = await db.update(projectFiles).set({ content: body.content, updatedAt: new Date() }).where(eq(projectFiles.id, existing.id)).returning();
      return Response.json({ file: updated, files: await getProjectFiles(id) });
    }
    const [created] = await db.insert(projectFiles).values({ projectId: id, path: targetPath, content: body.content }).returning();
    return Response.json({ file: created, files: await getProjectFiles(id) });
  } catch (error) { return apiErrorResponse(error); }
}
