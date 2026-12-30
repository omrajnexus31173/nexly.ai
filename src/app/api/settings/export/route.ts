import { eq } from "drizzle-orm";
import { db } from "@/db";
import { projectBuilds, projectCheckpoints, projectFiles, projectInstructions, projectMessages, projects } from "@/db/schema";
import { requireApiUser } from "@/lib/auth";
import { apiErrorResponse } from "@/lib/security";

export async function GET() {
  try {
    const user = await requireApiUser();
    const owned = await db.select().from(projects).where(eq(projects.userId, user.id));
    const exported = await Promise.all(owned.map(async (project) => ({
      project,
      files: await db.select().from(projectFiles).where(eq(projectFiles.projectId, project.id)),
      instructions: await db.select().from(projectInstructions).where(eq(projectInstructions.projectId, project.id)),
      messages: await db.select().from(projectMessages).where(eq(projectMessages.projectId, project.id)),
      builds: await db.select().from(projectBuilds).where(eq(projectBuilds.projectId, project.id)),
      checkpoints: await db.select().from(projectCheckpoints).where(eq(projectCheckpoints.projectId, project.id)),
    })));
    return new Response(JSON.stringify({ exportedAt: new Date().toISOString(), account: { id: user.id, name: user.name, email: user.email }, projects: exported }, null, 2), {
      headers: { "Content-Type": "application/json", "Content-Disposition": 'attachment; filename="nexly-workspace-export.json"' },
    });
  } catch (error) { return apiErrorResponse(error); }
}
