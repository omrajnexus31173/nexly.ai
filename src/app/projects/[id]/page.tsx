import { desc, eq } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";
import { db } from "@/db";
import { projects } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { ApiAuthError } from "@/lib/auth";
import { getOrCreateDefaultConversation, getOwnedProject, getProjectBundle } from "@/lib/projects";
import { getProviderStatus } from "@/lib/ai/providers";
import { getGithubIntegration } from "@/lib/integrations/github";
import { getVercelIntegration } from "@/lib/integrations/vercel";
import { WorkspaceClient } from "@/components/WorkspaceClient";

export const dynamic = "force-dynamic";

export default async function ProjectWorkspacePage({ params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) redirect("/auth?next=/dashboard");
  const { id } = await params;
  let bundle;
  try {
    await getOwnedProject(user.id, id);
    await getOrCreateDefaultConversation(user.id, id);
    bundle = await getProjectBundle(user.id, id);
  } catch (error) { if (error instanceof ApiAuthError) notFound(); throw error; }
  const [github, vercel, providerStatus, allProjects] = await Promise.all([
    getGithubIntegration(user.id),
    getVercelIntegration(user.id),
    getProviderStatus(user.id),
    db.select({ id: projects.id, name: projects.name, status: projects.status, lastBuildStatus: projects.lastBuildStatus, isPinned: projects.isPinned, updatedAt: projects.updatedAt })
      .from(projects)
      .where(eq(projects.userId, user.id))
      .orderBy(desc(projects.isPinned), desc(projects.updatedAt))
      .limit(60),
  ]);
  const serialized = JSON.parse(JSON.stringify(bundle));
  const serializedProjects = JSON.parse(JSON.stringify(allProjects));
  return (
    <WorkspaceClient
      initialBundle={serialized}
      allProjects={serializedProjects}
      currentUser={{ id: user.id, name: user.name, email: user.email }}
      integrations={{ github: Boolean(github), vercel: Boolean(vercel) }}
      providerStatus={{ configuredProviders: providerStatus.availability.filter((a) => a.configured).length, allowPaidModels: providerStatus.allowPaidModels, monthlyBudgetCents: providerStatus.monthlyBudgetCents }}
    />
  );
}
