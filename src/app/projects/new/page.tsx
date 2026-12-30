import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { NewProjectForm } from "@/components/NewProjectForm";

export const dynamic = "force-dynamic";

export default async function NewProjectPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/auth?next=/projects/new");
  return <NewProjectForm userName={user.name} />;
}
