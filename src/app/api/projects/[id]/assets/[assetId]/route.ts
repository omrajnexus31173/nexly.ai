import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { projectAssets } from "@/db/schema";
import { requireApiUser } from "@/lib/auth";
import { getOwnedProject } from "@/lib/projects";
import { apiErrorResponse } from "@/lib/security";

export async function GET(request: Request, context: { params: Promise<{ id: string; assetId: string }> }) {
  try {
    const user = await requireApiUser();
    const { id, assetId } = await context.params;
    await getOwnedProject(user.id, id);
    const [asset] = await db
      .select()
      .from(projectAssets)
      .where(and(eq(projectAssets.id, assetId), eq(projectAssets.projectId, id), eq(projectAssets.userId, user.id)))
      .limit(1);
    if (!asset) return Response.json({ error: "Asset not found" }, { status: 404 });
    const inline = new URL(request.url).searchParams.get("inline") === "1";
    const bytes = Buffer.from(asset.dataBase64, "base64");
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": asset.mime,
        "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${asset.name.replace(/"/g, "")}"`,
        "Cache-Control": "private, max-age=60",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) { return apiErrorResponse(error); }
}
