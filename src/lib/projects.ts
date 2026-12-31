import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import {
  conversations,
  projectAssets,
  projectBuilds,
  projectCheckpoints,
  projectFiles,
  projectInstructions,
  projectMessages,
  projects,
  type Project,
  type ProjectFile,
} from "@/db/schema";
import { ApiAuthError } from "./auth";

export async function getOwnedProject(userId: string, projectId: string): Promise<Project> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(projectId)) throw new ApiAuthError("Project not found", 404);
  const [project] = await db
    .select()
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
    .limit(1);
  if (!project) throw new ApiAuthError("Project not found", 404);
  return project;
}

export async function getProjectFiles(projectId: string): Promise<ProjectFile[]> {
  return db.select().from(projectFiles).where(eq(projectFiles.projectId, projectId)).orderBy(asc(projectFiles.path));
}

export async function getOrCreateDefaultConversation(userId: string, projectId: string) {
  const [existing] = await db
    .select()
    .from(conversations)
    .where(and(eq(conversations.projectId, projectId), eq(conversations.userId, userId)))
    .orderBy(asc(conversations.createdAt))
    .limit(1);
  if (existing) return existing;
  const [created] = await db
    .insert(conversations)
    .values({ projectId, userId, title: "Main conversation" })
    .returning();
  return created;
}

export async function resolveConversation(userId: string, projectId: string, conversationId?: string | null) {
  if (conversationId) {
    const [found] = await db
      .select()
      .from(conversations)
      .where(and(eq(conversations.id, conversationId), eq(conversations.projectId, projectId), eq(conversations.userId, userId)))
      .limit(1);
    if (found) return found;
    throw new ApiAuthError("Conversation not found", 404);
  }
  return getOrCreateDefaultConversation(userId, projectId);
}

export async function getProjectBundle(userId: string, projectId: string) {
  const project = await getOwnedProject(userId, projectId);
  const [files, instructions, messages, builds, checkpoints, convs, assets] = await Promise.all([
    getProjectFiles(projectId),
    db.select().from(projectInstructions).where(and(eq(projectInstructions.projectId, projectId), eq(projectInstructions.userId, userId))).orderBy(desc(projectInstructions.priority), desc(projectInstructions.createdAt)),
    db.select().from(projectMessages).where(and(eq(projectMessages.projectId, projectId), eq(projectMessages.userId, userId))).orderBy(asc(projectMessages.createdAt)).limit(200),
    db.select().from(projectBuilds).where(and(eq(projectBuilds.projectId, projectId), eq(projectBuilds.userId, userId))).orderBy(desc(projectBuilds.createdAt)).limit(12),
    db.select({ id: projectCheckpoints.id, label: projectCheckpoints.label, buildStatus: projectCheckpoints.buildStatus, createdAt: projectCheckpoints.createdAt, fileCount: projectCheckpoints.filesSnapshot }).from(projectCheckpoints).where(and(eq(projectCheckpoints.projectId, projectId), eq(projectCheckpoints.userId, userId))).orderBy(desc(projectCheckpoints.createdAt)).limit(15),
    db.select().from(conversations).where(and(eq(conversations.projectId, projectId), eq(conversations.userId, userId))).orderBy(desc(conversations.updatedAt)).limit(50),
    db.select({ id: projectAssets.id, kind: projectAssets.kind, name: projectAssets.name, mime: projectAssets.mime, prompt: projectAssets.prompt, sizeBytes: projectAssets.sizeBytes, createdAt: projectAssets.createdAt }).from(projectAssets).where(and(eq(projectAssets.projectId, projectId), eq(projectAssets.userId, userId))).orderBy(desc(projectAssets.createdAt)).limit(30),
  ]);
  return { project, files, instructions, messages, builds, checkpoints, conversations: convs, assets };
}

export async function saveFileMap(projectId: string, fileMap: Record<string, string>) {
  const existing = await getProjectFiles(projectId);
  const existingPaths = new Set(existing.map((f) => f.path));
  const incomingPaths = new Set(Object.keys(fileMap));
  const toDelete = existing.filter((f) => !incomingPaths.has(f.path)).map((f) => f.id);
  // Apply deletes+upserts atomically: a crash or concurrent write mid-save must
  // never leave a project with a half-applied file set. (PostgreSQL remains the
  // source of truth; callers checkpoint before patching for rollback.)
  await db.transaction(async (tx) => {
    if (toDelete.length) {
      await tx.delete(projectFiles).where(inArray(projectFiles.id, toDelete));
    }
    for (const [path, content] of Object.entries(fileMap)) {
      if (existingPaths.has(path)) {
        await tx.update(projectFiles).set({ content, updatedAt: new Date() }).where(and(eq(projectFiles.projectId, projectId), eq(projectFiles.path, path)));
      } else {
        await tx.insert(projectFiles).values({ projectId, path, content });
      }
    }
  });
}

export async function createCheckpoint(userId: string, projectId: string, label: string, buildStatus = "unknown") {
  const files = await getProjectFiles(projectId);
  const [checkpoint] = await db
    .insert(projectCheckpoints)
    .values({
      userId,
      projectId,
      label,
      buildStatus,
      filesSnapshot: files.map((f) => ({ path: f.path, content: f.content })),
    })
    .returning();
  return checkpoint;
}

export async function restoreCheckpoint(userId: string, projectId: string, checkpointId: string) {
  const project = await getOwnedProject(userId, projectId);
  const [checkpoint] = await db
    .select()
    .from(projectCheckpoints)
    .where(and(eq(projectCheckpoints.id, checkpointId), eq(projectCheckpoints.projectId, projectId), eq(projectCheckpoints.userId, userId)))
    .limit(1);
  if (!checkpoint) throw new ApiAuthError("Checkpoint not found", 404);
  await createCheckpoint(userId, projectId, "Before restoring checkpoint", "backup");
  const map: Record<string, string> = {};
  for (const item of checkpoint.filesSnapshot) map[item.path] = item.content;
  await saveFileMap(projectId, map);
  // Invalidate the stored preview artifact: bumping previewVersion makes the
  // next preview request miss the artifact cache and rebuild from the
  // restored files, instead of serving the pre-restore app.
  await db.update(projects).set({ updatedAt: new Date(), previewVersion: project.previewVersion + 1 }).where(eq(projects.id, projectId));
  return checkpoint;
}

export function inferProjectCategory(description: string): string {
  const lower = description.toLowerCase();
  if (/shop|store|commerce|cart|product|marketplace/.test(lower)) return "ecommerce";
  if (/dashboard|analytics|admin|crm|management|inventory|saas/.test(lower)) return "dashboard";
  if (/portfolio|personal|resume|agency|landing|marketing|website/.test(lower)) return "website";
  if (/book|appointment|schedule|clinic|restaurant/.test(lower)) return "booking";
  if (/ai|assistant|chat|copilot|generator/.test(lower)) return "ai-app";
  if (/api|backend|service|webhook/.test(lower)) return "api";
  return "web-app";
}

export function validateStack(stack: string): "react" | "html" | "next" | "node" {
  if (stack === "html" || stack === "next" || stack === "node") return stack;
  return "react";
}
