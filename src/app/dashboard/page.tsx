import { redirect } from "next/navigation";
import { desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { modelUsageLogs, projects, projectFiles } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { DashboardClient } from "@/components/DashboardClient";
import { getGithubIntegration } from "@/lib/integrations/github";
import { getVercelIntegration } from "@/lib/integrations/vercel";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/auth?next=/dashboard");
  const [rows, usageRows, fileCounts, github, vercel] = await Promise.all([
    db.select().from(projects).where(eq(projects.userId, user.id)).orderBy(desc(projects.isPinned), desc(projects.updatedAt)),
    db.select().from(modelUsageLogs).where(eq(modelUsageLogs.userId, user.id)),
    db.select({ projectId: projectFiles.projectId, count: sql<number>`count(*)::int` }).from(projectFiles).groupBy(projectFiles.projectId),
    getGithubIntegration(user.id),
    getVercelIntegration(user.id),
  ]);
  const countMap = new Map(fileCounts.map((f) => [f.projectId, f.count]));
  const initialProjects = rows.map((p) => ({ id: p.id, name: p.name, description: p.description, stack: p.stack, category: p.category, status: p.status, lastBuildStatus: p.lastBuildStatus, previewVersion: p.previewVersion, deploymentState: p.deploymentState, deploymentUrl: p.deploymentUrl, repositoryFullName: p.repositoryFullName, isPinned: p.isPinned, updatedAt: p.updatedAt.toISOString(), fileCount: countMap.get(p.id) || 0 }));
  const usage = { totalCalls: usageRows.length, totalCostCents: usageRows.reduce((sum, row) => sum + row.costCents, 0), errorCount: usageRows.filter((r) => r.status === "error").length };
  return <DashboardClient user={{ id: user.id, name: user.name, email: user.email }} initialProjects={initialProjects} usage={usage} integrations={{ github: Boolean(github), vercel: Boolean(vercel), supabase: true }} />;
}
