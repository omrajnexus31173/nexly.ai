import { desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { projectBuilds, projectFiles, projectInstructions, projectMessages, projects } from "@/db/schema";
import { persistBuildResult, runProjectBuild } from "@/lib/agent/build";
import { createDevelopmentPlan, createSpecification, generateProjectFiles } from "@/lib/agent/scaffold";
import { requireApiUser } from "@/lib/auth";
import { getProjectFiles, saveFileMap } from "@/lib/projects";
import { UNTITLED_PROJECT_NAME, deriveProjectTitle } from "@/lib/project-title";
import { apiErrorResponse, rateLimit, recordAudit } from "@/lib/security";
import type { SupportedStack } from "@/lib/types";

const createSchema = z.object({
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().min(10).max(4000),
  stack: z.enum(["react", "html", "next", "node"]).default("react"),
  planningMode: z.enum(["instant", "plan-first"]).default("instant"),
  instructions: z.string().max(2000).optional(),
  attachments: z.array(z.object({ name: z.string().max(120), content: z.string().max(20_000) })).max(5).optional(),
});

// Conversation-first creation ("New Project" → workspace immediately):
// a bare project row — no name/description demanded up front, no blueprint
// message, no scaffold, no build. The first chat message auto-titles it
// (see the agent route). Everything else about creation is unchanged.
const conversationCreateSchema = z.object({
  conversation: z.literal(true),
  name: z.string().trim().min(2).max(100).optional(),
  description: z.string().trim().max(4000).optional(),
  stack: z.enum(["react", "html", "next", "node"]).optional(),
});

export async function GET() {
  try {
    const user = await requireApiUser();
    const rows = await db.select().from(projects).where(eq(projects.userId, user.id)).orderBy(desc(projects.updatedAt));
    const ids = rows.map((p) => p.id);
    const [builds, files] = ids.length
      ? await Promise.all([
          db.select().from(projectBuilds).where(inArray(projectBuilds.projectId, ids)).orderBy(desc(projectBuilds.createdAt)),
          db.select({ projectId: projectFiles.projectId, count: sql<number>`count(*)::int` }).from(projectFiles).where(inArray(projectFiles.projectId, ids)).groupBy(projectFiles.projectId),
        ])
      : [[], []];
    const fileCounts = new Map<string, number>();
    for (const f of files) fileCounts.set(f.projectId, f.count);
    return Response.json({
      projects: rows.map((project) => ({
        ...project,
        fileCount: fileCounts.get(project.id) || 0,
        lastBuild: builds.find((b) => b.projectId === project.id) || null,
      })),
    });
  } catch (error) { return apiErrorResponse(error); }
}

export async function POST(request: Request) {
  try {
    const user = await requireApiUser();
    const limit = rateLimit(`create-project:${user.id}`, 12, 300_000);
    if (!limit.allowed) return Response.json({ error: `Project creation rate limit reached. Retry in ${limit.retryAfter}s` }, { status: 429 });
    const rawBody = await request.json().catch(() => ({}));
    if ((rawBody as { conversation?: unknown })?.conversation === true) {
      const parsedConversation = conversationCreateSchema.safeParse(rawBody);
      if (!parsedConversation.success) return Response.json({ error: parsedConversation.error.issues[0]?.message || "Invalid conversation details" }, { status: 400 });
      const stack = parsedConversation.data.stack || "react";
      const description = parsedConversation.data.description || "";
      const name = parsedConversation.data.name || (description ? deriveProjectTitle(description) : UNTITLED_PROJECT_NAME);
      const spec = createSpecification({ name, description, stack, attachments: [], instructions: [] });
      const plan = createDevelopmentPlan(spec);
      const [project] = await db.insert(projects).values({ userId: user.id, name, description, stack, category: spec.category, status: "planning", attachments: [], specification: spec as unknown as Record<string, unknown>, plan }).returning();
      await recordAudit(user.id, project.id, "project.created", { stack, planningMode: "conversation" });
      return Response.json({ project }, { status: 201 });
    }
    const parsed = createSchema.safeParse(rawBody);
    if (!parsed.success) return Response.json({ error: parsed.error.issues[0]?.message || "Invalid project details" }, { status: 400 });
    const { name, description, stack, planningMode, instructions, attachments = [] } = parsed.data;
    const spec = createSpecification({ name, description, stack, attachments, instructions: instructions ? [instructions] : [] });
    const plan = createDevelopmentPlan(spec);
    const initialStatus = planningMode === "plan-first" ? "planning" : "building";
    const [project] = await db.insert(projects).values({ userId: user.id, name, description, stack, category: spec.category, status: initialStatus, attachments, specification: spec as unknown as Record<string, unknown>, plan }).returning();
    if (instructions?.trim()) {
      await db.insert(projectInstructions).values({ userId: user.id, projectId: project.id, content: instructions.trim(), category: "requirement", priority: 10 });
    }
    await db.insert(projectMessages).values({ userId: user.id, projectId: project.id, role: "assistant", mode: "plan", content: `**Blueprint created for ${name}**\n\n${((plan.steps as Array<{ phase: string; title: string; details: string }>) || []).map((step) => `${step.phase}. **${step.title}** — ${step.details}`).join("\n\n")}\n\n${planningMode === "plan-first" ? "Review the plan and click **Approve & Build** when ready." : "Building the initial project now..."}` });

    if (planningMode === "instant") {
      const files = generateProjectFiles({ name, description, stack: stack as SupportedStack, attachments, instructions: instructions ? [instructions] : [] });
      await saveFileMap(project.id, files);
      const result = await runProjectBuild(project, files);
      const persisted = await persistBuildResult(user.id, project.id, result);
      const [updated] = await db.update(projects).set({ status: result.status === "success" ? "ready" : "needs_fix", plan: { ...plan, approved: result.status === "success" } }).where(eq(projects.id, project.id)).returning();
      project.status = updated?.status || project.status;
      project.previewVersion = persisted.project?.previewVersion || 0;
      await db.insert(projectMessages).values({ userId: user.id, projectId: project.id, role: "assistant", mode: "build", content: result.status === "success"
        ? `Generated ${Object.keys(files).length} real source files and compiled a working live preview (v${result.previewVersion}). Explore the preview, edit any file, or request targeted changes.`
        : `Generated ${Object.keys(files).length} files, but the build reported errors. Open "Build details" under the preview to see the problem.` });
    }
    await recordAudit(user.id, project.id, "project.created", { stack, planningMode });
    return Response.json({ project }, { status: 201 });
  } catch (error) { return apiErrorResponse(error); }
}
