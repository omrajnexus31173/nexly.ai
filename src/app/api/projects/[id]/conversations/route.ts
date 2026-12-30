import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { conversations, projectMessages } from "@/db/schema";
import { requireApiUser } from "@/lib/auth";
import { getOrCreateDefaultConversation, getOwnedProject } from "@/lib/projects";
import { apiErrorResponse } from "@/lib/security";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireApiUser();
    const { id } = await context.params;
    await getOwnedProject(user.id, id);
    await getOrCreateDefaultConversation(user.id, id);
    const rows = await db
      .select()
      .from(conversations)
      .where(and(eq(conversations.projectId, id), eq(conversations.userId, user.id)))
      .orderBy(conversations.updatedAt);
    return Response.json({ conversations: rows.reverse() });
  } catch (error) { return apiErrorResponse(error); }
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireApiUser();
    const { id } = await context.params;
    await getOwnedProject(user.id, id);
    const body = await request.json().catch(() => ({}));
    const title = String(body.title || "New conversation").trim().slice(0, 80) || "New conversation";
    const [created] = await db.insert(conversations).values({ projectId: id, userId: user.id, title }).returning();
    return Response.json({ conversation: created }, { status: 201 });
  } catch (error) { return apiErrorResponse(error); }
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireApiUser();
    const { id } = await context.params;
    await getOwnedProject(user.id, id);
    const body = await request.json();
    if (typeof body.conversationId !== "string" || typeof body.title !== "string" || !body.title.trim()) {
      return Response.json({ error: "conversationId and a non-empty title are required." }, { status: 400 });
    }
    const [updated] = await db
      .update(conversations)
      .set({ title: body.title.trim().slice(0, 80), updatedAt: new Date() })
      .where(and(eq(conversations.id, body.conversationId), eq(conversations.projectId, id), eq(conversations.userId, user.id)))
      .returning();
    if (!updated) return Response.json({ error: "Conversation not found" }, { status: 404 });
    return Response.json({ conversation: updated });
  } catch (error) { return apiErrorResponse(error); }
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireApiUser();
    const { id } = await context.params;
    await getOwnedProject(user.id, id);
    const conversationId = new URL(request.url).searchParams.get("conversationId");
    if (!conversationId) return Response.json({ error: "Missing conversationId" }, { status: 400 });
    const [target] = await db
      .select()
      .from(conversations)
      .where(and(eq(conversations.id, conversationId), eq(conversations.projectId, id), eq(conversations.userId, user.id)))
      .limit(1);
    if (!target) return Response.json({ error: "Conversation not found" }, { status: 404 });
    await db.delete(projectMessages).where(and(eq(projectMessages.conversationId, conversationId), eq(projectMessages.userId, user.id)));
    await db.delete(conversations).where(eq(conversations.id, conversationId));
    await getOrCreateDefaultConversation(user.id, id);
    return Response.json({ ok: true });
  } catch (error) { return apiErrorResponse(error); }
}
