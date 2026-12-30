import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { projects } from "@/db/schema";
import { requireApiUser } from "@/lib/auth";
import { getOwnedProject, getProjectBundle } from "@/lib/projects";
import { apiErrorResponse, recordAudit } from "@/lib/security";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireApiUser();
    const { id } = await context.params;
    const bundle = await getProjectBundle(user.id, id);
    return Response.json(bundle);
  } catch (error) { return apiErrorResponse(error); }
}

const updateSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  description: z.string().trim().max(4000).optional(),
  approvePlan: z.boolean().optional(),
  status: z.string().max(40).optional(),
  isPinned: z.boolean().optional(),
});

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireApiUser();
    const { id } = await context.params;
    const project = await getOwnedProject(user.id, id);
    const parsed = updateSchema.safeParse(await request.json());
    if (!parsed.success) return Response.json({ error: parsed.error.issues[0]?.message || "Invalid update" }, { status: 400 });
    const update: Partial<typeof projects.$inferInsert> = { updatedAt: new Date() };
    if (parsed.data.name) update.name = parsed.data.name;
    if (parsed.data.description !== undefined) update.description = parsed.data.description;
    if (parsed.data.status) update.status = parsed.data.status;
    if (parsed.data.isPinned !== undefined) update.isPinned = parsed.data.isPinned;
    if (parsed.data.approvePlan) {
      update.plan = { ...(project.plan || {}), approved: true, approvedAt: new Date().toISOString() };
      update.status = "approved";
    }
    const [updated] = await db.update(projects).set(update).where(eq(projects.id, id)).returning();
    await recordAudit(user.id, id, "project.updated", { keys: Object.keys(parsed.data) });
    return Response.json({ project: updated });
  } catch (error) { return apiErrorResponse(error); }
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireApiUser();
    const { id } = await context.params;
    await getOwnedProject(user.id, id);
    await db.delete(projects).where(eq(projects.id, id));
    await recordAudit(user.id, id, "project.deleted", {});
    return Response.json({ ok: true });
  } catch (error) { return apiErrorResponse(error); }
}
