import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { NewProjectStarter } from "@/components/NewProjectStarter";

export const dynamic = "force-dynamic";

/**
 * "New Project" no longer shows a setup form. Signed-in users land here
 * only momentarily: NewProjectStarter creates a bare conversation project
 * and replaces the URL with its workspace, where the conversation starts
 * immediately (name derived from the first message; preview appears only
 * when real generation begins).
 */
export default async function NewProjectPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/auth?next=/projects/new");
  return <NewProjectStarter />;
}
