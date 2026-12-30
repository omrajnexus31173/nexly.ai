import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import {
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

export async function getProjectBundle(userId: string, projectId: string) {
  const project = await getOwnedProject(userId, projectId);
  const [files, instructions, messages, builds, checkpoints] = await Promise.all([
    getProjectFiles(projectId),
    db.select().from(projectInstructions).where(and(eq(projectInstructions.projectId, projectId), eq(projectInstructions.userId, userId))).orderBy(desc(projectInstructions.priority), desc(projectInstructions.createdAt)),
    db.select().from(projectMessages).where(and(eq(projectMessages.projectId, projectId), eq(projectMessages.userId, userId))).orderBy(asc(projectMessages.createdAt)).limit(80),
    db.select().from(projectBuilds).where(and(eq(projectBuilds.projectId, projectId), eq(projectBuilds.userId, userId))).orderBy(desc(projectBuilds.createdAt)).limit(12),
    db.select({ id: projectCheckpoints.id, label: projectCheckpoints.label, buildStatus: projectCheckpoints.buildStatus, createdAt: projectCheckpoints.createdAt, fileCount: projectCheckpoints.filesSnapshot }).from(projectCheckpoints).where(and(eq(projectCheckpoints.projectId, projectId), eq(projectCheckpoints.userId, userId))).orderBy(desc(projectCheckpoints.createdAt)).limit(15),
  ]);
  return { project, files, instructions, messages, builds, checkpoints };
}

export async function saveFileMap(projectId: string, fileMap: Record<string, string>) {
  const existing = await getProjectFiles(projectId);
  const existingPaths = new Set(existing.map((f) => f.path));
  const incomingPaths = new Set(Object.keys(fileMap));
  const toDelete = existing.filter((f) => !incomingPaths.has(f.path)).map((f) => f.id);
  if (toDelete.length) {
    await db.delete(projectFiles).where(inArray(projectFiles.id, toDelete));
  }
  for (const [path, content] of Object.entries(fileMap)) {
    if (existingPaths.has(path)) {
      await db.update(projectFiles).set({ content, updatedAt: new Date() }).where(and(eq(projectFiles.projectId, projectId), eq(projectFiles.path, path)));
    } else {
      await db.insert(projectFiles).values({ projectId, path, content });
    }
  }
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
  await getOwnedProject(userId, projectId);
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
  await db.update(projects).set({ updatedAt: new Date() }).where(eq(projects.id, projectId));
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
