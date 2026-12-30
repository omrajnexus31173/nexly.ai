import JSZip from "jszip";
import { getOwnedProject, getProjectFiles } from "@/lib/projects";
import { requireApiUser } from "@/lib/auth";
import { apiErrorResponse } from "@/lib/security";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireApiUser();
    const { id } = await context.params;
    const project = await getOwnedProject(user.id, id);
    const files = await getProjectFiles(id);
    const zip = new JSZip();
    const folder = zip.folder(project.name.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "nexly-project");
    for (const file of files) folder?.file(file.path, file.content);
    const buffer = await zip.generateAsync({ type: "uint8array" });
    return new Response(Buffer.from(buffer), { headers: { "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="${project.name.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "nexly-project"}.zip"` } });
  } catch (error) { return apiErrorResponse(error); }
}
