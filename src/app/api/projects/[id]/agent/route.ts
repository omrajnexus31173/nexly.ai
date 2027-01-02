import { db } from "@/db";
import { conversations, projectMessages, projects } from "@/db/schema";
import { runAgentSession } from "@/lib/agent/engine";
import { prepareAttachments, type PreparedAttachments } from "@/lib/attachment-processing";
import { requireApiUser } from "@/lib/auth";
import { getOwnedProject, resolveConversation } from "@/lib/projects";
import { deriveProjectTitle, isUntitledProjectName } from "@/lib/project-title";
import { apiErrorResponse, rateLimit, recordAudit } from "@/lib/security";
import type { OperatingMode } from "@/lib/types";
import { eq } from "drizzle-orm";

// Agent sessions stream over SSE and may run multi-step builds; allow the
// longest platform function duration and never statically cache the response.
export const maxDuration = 300;
export const dynamic = "force-dynamic";

// Attachment validation/extraction lives in @/lib/attachment-processing:
// magic-byte sniffing for images/PDFs, server-side pdfjs text extraction,
// OCR for scanned pages, and rendered page images for vision models.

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
    const conversation = await resolveConversation(user.id, id, typeof body.conversationId === "string" ? body.conversationId : null);

    // The user message is inserted inside the stream (below) once
    // attachments are prepared, so its metadata carries accurate
    // name/kind/size/page info from real processing.
    // Conversation-first projects are born "Untitled project": title the
    // project (and seed its description) from the first user message —
    // the same moment the conversation itself gets its title below.
    // Real names are never overwritten.
    if (isUntitledProjectName(project.name)) {
      const title = deriveProjectTitle(prompt);
      await db.update(projects).set({
        name: title,
        ...(project.description?.trim() ? {} : { description: prompt.slice(0, 4000) }),
        updatedAt: new Date(),
      }).where(eq(projects.id, id));
      project.name = title;
    }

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
          // Prepare attachments inside the stream so extraction progress
          // (reading PDF, OCR, page renders) reaches the user live.
          let prepared: PreparedAttachments = { context: "", images: [], userImageNames: [], rejected: [], metadata: [] };
          try {
            prepared = await prepareAttachments(body.attachments, prompt, (message) => send({ type: "status", message }));
          } catch { prepared.rejected.push({ name: "attachment", reason: "attachment processing failed unexpectedly" }); }
          for (const r of prepared.rejected) send({ type: "fallback", message: `Skipped "${r.name}" — ${r.reason}.` });
          await db.insert(projectMessages).values({
            userId: user.id,
            projectId: id,
            conversationId: conversation.id,
            role: "user",
            content: prompt,
            mode,
            metadata: prepared.metadata.length ? { attachments: prepared.metadata } : {},
          });
          if (prepared.rejected.length) { void recordAudit(user.id, id, "attachments.rejected", { count: prepared.rejected.length }); }
          const effectivePrompt = `${prompt}${prepared.context}`;
          const result = await runAgentSession({ userId: user.id, projectId: id, prompt: effectivePrompt, mode, preference, signal: abortController.signal, images: prepared.images, conversationId: conversation.id, onEvent: send });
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
