import { db } from "@/db";
import { projectMessages, projects } from "@/db/schema";
import { runAgentSession } from "@/lib/agent/engine";
import { requireApiUser } from "@/lib/auth";
import { getOwnedProject } from "@/lib/projects";
import { apiErrorResponse, rateLimit } from "@/lib/security";
import type { OperatingMode } from "@/lib/types";
import { eq } from "drizzle-orm";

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
    await db.insert(projectMessages).values({ userId: user.id, projectId: id, role: "user", content: prompt, mode });

    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (event: Record<string, unknown>) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        try {
          const result = await runAgentSession({ userId: user.id, projectId: id, prompt, mode, preference, onEvent: send });
          await db.insert(projectMessages).values({ userId: user.id, projectId: id, role: "assistant", content: result.message || "Task completed.", mode, providerUsed: result.modelLabel, metadata: { changedPaths: result.changedPaths, fallbackFrom: result.fallbackFrom } });
          await db.update(projects).set({ status: result.changedPaths?.length ? "ready" : project.status, updatedAt: new Date() }).where(eq(projects.id, id));
          send({ type: "done", ok: result.ok, model: result.modelLabel, changedPaths: result.changedPaths });
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          await db.insert(projectMessages).values({ userId: user.id, projectId: id, role: "assistant", content: `Agent stopped: ${message}`, mode, metadata: { error: true } });
          send({ type: "error", message });
          send({ type: "done", ok: false });
        } finally { controller.close(); }
      },
    });
    return new Response(stream, { headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive" } });
  } catch (error) { return apiErrorResponse(error); }
}
