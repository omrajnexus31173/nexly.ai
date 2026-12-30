import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { projectInstructions } from "@/db/schema";
import { requireApiUser } from "@/lib/auth";
import { getOwnedProject } from "@/lib/projects";
import { apiErrorResponse } from "@/lib/security";

const createSchema = z.object({ content: z.string().trim().min(4).max(1500), category: z.string().max(40).default("requirement"), priority: z.number().int().min(1).max(100).default(10) });

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireApiUser();
    const { id } = await context.params;
    await getOwnedProject(user.id, id);
    const instructions = await db.select().from(projectInstructions).where(and(eq(projectInstructions.projectId, id), eq(projectInstructions.userId, user.id))).orderBy(desc(projectInstructions.priority), desc(projectInstructions.createdAt));
    return Response.json({ instructions });
  } catch (error) { return apiErrorResponse(error); }
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireApiUser();
    const { id } = await context.params;
    await getOwnedProject(user.id, id);
    const parsed = createSchema.safeParse(await request.json());
    if (!parsed.success) return Response.json({ error: parsed.error.issues[0]?.message || "Invalid instruction" }, { status: 400 });
    const [created] = await db.insert(projectInstructions).values({ userId: user.id, projectId: id, ...parsed.data }).returning();
    return Response.json({ instruction: created }, { status: 201 });
  } catch (error) { return apiErrorResponse(error); }
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireApiUser();
    const { id } = await context.params;
    await getOwnedProject(user.id, id);
    const { instructionId, isActive, content } = await request.json();
    const [updated] = await db.update(projectInstructions).set({ ...(typeof isActive === "boolean" ? { isActive } : {}), ...(typeof content === "string" ? { content: content.slice(0, 1500) } : {}) }).where(and(eq(projectInstructions.id, instructionId), eq(projectInstructions.projectId, id), eq(projectInstructions.userId, user.id))).returning();
    if (!updated) return Response.json({ error: "Instruction not found" }, { status: 404 });
    return Response.json({ instruction: updated });
  } catch (error) { return apiErrorResponse(error); }
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireApiUser();
    const { id } = await context.params;
    await getOwnedProject(user.id, id);
    const instructionId = new URL(request.url).searchParams.get("instructionId");
    if (!instructionId) return Response.json({ error: "Missing instructionId" }, { status: 400 });
    await db.delete(projectInstructions).where(and(eq(projectInstructions.id, instructionId), eq(projectInstructions.projectId, id), eq(projectInstructions.userId, user.id)));
    return Response.json({ ok: true });
  } catch (error) { return apiErrorResponse(error); }
}
