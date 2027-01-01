import { db } from "@/db";
import { conversations, projectMessages, projects } from "@/db/schema";
import { runAgentSession } from "@/lib/agent/engine";
import { requireApiUser } from "@/lib/auth";
import { getOwnedProject, resolveConversation } from "@/lib/projects";
import { apiErrorResponse, rateLimit } from "@/lib/security";
import type { OperatingMode } from "@/lib/types";
import { eq } from "drizzle-orm";

// Agent sessions stream over SSE and may run multi-step builds; allow the
// longest platform function duration and never statically cache the response.
export const maxDuration = 300;
export const dynamic = "force-dynamic";

type AttachmentInput =
  | { name: string; kind: "text"; content: string }
  | { name: string; kind: "image"; mediaType: string; data: string };

const IMAGE_MEDIA_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
const MAX_IMAGE_BASE64 = 7_000_000; // ~5 MB binary, matching the client intake limit

function sanitizeAttachments(raw: unknown): AttachmentInput[] {
  if (!Array.isArray(raw)) return [];
  const attachments: AttachmentInput[] = [];
  for (const item of raw.slice(0, 4)) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const name = String(record.name || "attachment").slice(0, 120);
    if (record.kind === "image") {
      const mediaType = String(record.mediaType || "");
      const data = String(record.data || "");
      if (!IMAGE_MEDIA_TYPES.has(mediaType)) continue;
      if (!/^[A-Za-z0-9+/=_-]+$/.test(data) || data.length > MAX_IMAGE_BASE64) continue;
      attachments.push({ name, kind: "image", mediaType, data });
      continue;
    }
    const content = String(record.content || "").slice(0, 20_000);
    if (content) attachments.push({ name, kind: "text", content });
  }
  return attachments;
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireApiUser();
    const { id } = await context.params;
    const project = await getOwnedProject(user.id, id);
    const limit = rateLimit(`agent:${user.id}`, 20, 300_000);
    if (!limit.allowed) return Response.json({ error: `Agent rate limit reached. Retry in ${limit.retryAfter}s` }, { status: 429 });
    const body = await request.json();
    const prompt = String(body.prompt || "").trim();
    if (!prompt || prompt.length > 6000) return Response.json({ error: "Prompt must be between 1 and 6000 characters." }, { status: 400 });
    const mode: OperatingMode = ["plan", "build", "chat"].includes(body.mode) ? body.mode : "chat";
    const preference = String(body.preference || "auto").slice(0, 40);
    const attachments = sanitizeAttachments(body.attachments);
    const conversation = await resolveConversation(user.id, id, typeof body.conversationId === "string" ? body.conversationId : null);

    const attachmentContext = attachments
      .filter((a): a is Extract<AttachmentInput, { kind: "text" }> => a.kind === "text")
      .map((a) => `\n\n--- Attachment: ${a.name} (text) ---\n${a.content.slice(0, 12_000)}`)
      .join("");
    const images = attachments
      .filter((a): a is Extract<AttachmentInput, { kind: "image" }> => a.kind === "image")
      .map((a) => ({ name: a.name, mediaType: a.mediaType, data: a.data }));
    const imageNote = images.length ? `\n\n[User attached image(s): ${images.map((i) => i.name).join(", ")} — analyze the attached image(s) directly.]` : "";
    const effectivePrompt = `${prompt}${attachmentContext}${imageNote}`;

    await db.insert(projectMessages).values({
      userId: user.id,
      projectId: id,
      conversationId: conversation.id,
      role: "user",
      content: prompt,
      mode,
      metadata: attachments.length ? { attachments: attachments.map((a) => ({ name: a.name, kind: a.kind, size: a.kind === "text" ? a.content.length : a.data.length })) } : {},
    });
    if (conversation.title === "New conversation" || conversation.title === "Main conversation") {
      await db.update(conversations).set({ title: prompt.slice(0, 48), updatedAt: new Date() }).where(eq(conversations.id, conversation.id));
    } else {
      await db.update(conversations).set({ updatedAt: new Date() }).where(eq(conversations.id, conversation.id));
    }

    const encoder = new TextEncoder();
    const abortController = new AbortController();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (event: Record<string, unknown>) => {
          try { controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`)); }
          catch { abortController.abort(); }
        };
        try {
          const result = await runAgentSession({ userId: user.id, projectId: id, prompt: effectivePrompt, mode, preference, signal: abortController.signal, images, onEvent: send });
          await db.insert(projectMessages).values({ userId: user.id, projectId: id, conversationId: conversation.id, role: "assistant", content: result.message || "Task completed.", mode, providerUsed: result.modelLabel, metadata: { changedPaths: result.changedPaths, fallbackFrom: result.fallbackFrom } });
          await db.update(projects).set({ status: result.changedPaths?.length ? "ready" : project.status, updatedAt: new Date() }).where(eq(projects.id, id));
          send({ type: "done", ok: result.ok, model: result.modelLabel, changedPaths: result.changedPaths });
        } catch (error) {
          const aborted = abortController.signal.aborted || (error instanceof Error && error.name === "AbortError");
          const message = aborted ? "Generation stopped by user." : error instanceof Error ? error.message : String(error);
          await db.insert(projectMessages).values({ userId: user.id, projectId: id, conversationId: conversation.id, role: "assistant", content: aborted ? "Generation stopped. No further changes were applied; any files already written remain saved and checkpointed where applicable." : `Agent stopped: ${message}`, mode, metadata: { error: true, aborted } }).catch(() => {});
          send({ type: "error", message });
          send({ type: "done", ok: false });
        } finally { try { controller.close(); } catch { /* already closed */ } }
      },
      cancel() { abortController.abort(); },
    });
    return new Response(stream, { headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive" } });
  } catch (error) { return apiErrorResponse(error); }
}
