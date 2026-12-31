import { getCurrentUser } from "@/lib/auth";
import { getLatestPreviewHtml } from "@/lib/agent/build";
import { projectGenerationTier } from "@/lib/agent/tiers";
import { getOwnedProject } from "@/lib/projects";
import { apiErrorResponse } from "@/lib/security";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await getCurrentUser();
    if (!user) return new Response("Authentication required", { status: 401 });
    const { id } = await context.params;
    const project = await getOwnedProject(user.id, id);
    const tier = projectGenerationTier((project as { generationSource?: string }).generationSource || "");
    const html = await getLatestPreviewHtml(user.id, id);
    if (!html) return new Response("<html><body style='font-family:sans-serif;background:#f8fafc;color:#334155;padding:32px'><h2>Preview unavailable</h2><p>Build the project to see a live preview here. If an older build exists, restore it from History, or open Build details to see the problem.</p></body></html>", { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
    return new Response(html, {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store, max-age=0",
        ...(tier ? { "X-Project-Generation-Tier": tier } : {}),
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'",
      },
    });
  } catch (error) { return apiErrorResponse(error); }
}
