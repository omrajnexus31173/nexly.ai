import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { ApiAuthError } from "@/lib/auth";
import { getProjectBundle } from "@/lib/projects";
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
  try { bundle = await getProjectBundle(user.id, id); }
  catch (error) { if (error instanceof ApiAuthError) notFound(); throw error; }
  const [github, vercel, providerStatus] = await Promise.all([
    getGithubIntegration(user.id),
    getVercelIntegration(user.id),
    getProviderStatus(user.id),
  ]);
  const serialized = JSON.parse(JSON.stringify(bundle));
  return <WorkspaceClient initialBundle={serialized} integrations={{ github: Boolean(github), vercel: Boolean(vercel) }} providerStatus={{ configuredProviders: providerStatus.availability.filter((a) => a.configured).length, allowPaidModels: providerStatus.allowPaidModels, monthlyBudgetCents: providerStatus.monthlyBudgetCents }} />;
}
