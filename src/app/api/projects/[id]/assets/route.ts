import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { projectAssets, projectBuilds } from "@/db/schema";
import { buildPdfBuffer, type PdfSection } from "@/lib/assets/pdf";
import { generateProjectImage } from "@/lib/assets/image";
import { requireApiUser } from "@/lib/auth";
import { getOwnedProject, getProjectFiles } from "@/lib/projects";
import { apiErrorResponse, rateLimit, recordAudit } from "@/lib/security";

type SpecLike = { summary?: string; coreFeatures?: string[]; dataModel?: string[]; integrations?: string[]; guardrails?: string[] };
type PlanLike = { steps?: Array<{ phase: string; title: string; details: string }> };

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireApiUser();
    const { id } = await context.params;
    await getOwnedProject(user.id, id);
    const assets = await db
      .select({ id: projectAssets.id, kind: projectAssets.kind, name: projectAssets.name, mime: projectAssets.mime, prompt: projectAssets.prompt, sizeBytes: projectAssets.sizeBytes, createdAt: projectAssets.createdAt })
      .from(projectAssets)
      .where(eq(projectAssets.projectId, id))
      .orderBy(desc(projectAssets.createdAt))
      .limit(50);
    return Response.json({ assets });
  } catch (error) { return apiErrorResponse(error); }
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireApiUser();
    const { id } = await context.params;
    const project = await getOwnedProject(user.id, id);
    const limit = rateLimit(`assets:${user.id}`, 12, 300_000);
    if (!limit.allowed) return Response.json({ error: `Asset generation rate limit reached. Retry in ${limit.retryAfter}s` }, { status: 429 });
    const body = await request.json();
    const kind = String(body.kind || "");

    if (kind === "image") {
      const prompt = String(body.prompt || "").trim();
      if (!prompt || prompt.length > 1500) return Response.json({ error: "Describe the image in 1–1500 characters." }, { status: 400 });
      const generated = await generateProjectImage(user.id, id, prompt);
      const [asset] = await db.insert(projectAssets).values({
        projectId: id, userId: user.id, kind: "image", name: generated.name, mime: generated.mime,
        prompt, dataBase64: generated.dataBase64, sizeBytes: Math.floor(generated.dataBase64.length * 0.75),
      }).returning();
      await recordAudit(user.id, id, "asset.image_generated", { provider: generated.provider, model: generated.model });
      return Response.json({ asset: { id: asset.id, kind: asset.kind, name: asset.name, mime: asset.mime, prompt: asset.prompt, sizeBytes: asset.sizeBytes, createdAt: asset.createdAt, provider: generated.provider, model: generated.model } }, { status: 201 });
    }

    if (kind === "pdf") {
      const [files, builds] = await Promise.all([
        getProjectFiles(id),
        db.select().from(projectBuilds).where(eq(projectBuilds.projectId, id)).orderBy(desc(projectBuilds.createdAt)).limit(1),
      ]);
      const spec = (project.specification || {}) as SpecLike;
      const plan = (project.plan || {}) as PlanLike;
      const title = String(body.title || `${project.name} — Project Report`).slice(0, 120);
      const sections: PdfSection[] = [
        { heading: "Overview", lines: [project.description, `Stack: ${project.stack.toUpperCase()} · Category: ${project.category} · Status: ${project.status} · Last build: ${project.lastBuildStatus} (preview v${project.previewVersion})`] },
      ];
      if (spec.summary) sections.push({ heading: "Specification", lines: [spec.summary] });
      if (spec.coreFeatures?.length) sections.push({ heading: "Core capabilities", lines: spec.coreFeatures.map((f) => `- ${f}`) });
      if (plan.steps?.length) sections.push({ heading: "Development plan", lines: plan.steps.map((s) => `${s.phase}. ${s.title} — ${s.details}`) });
      if (spec.dataModel?.length) sections.push({ heading: "Data model", lines: spec.dataModel.map((d) => `- ${d}`) });
      if (spec.integrations?.length) sections.push({ heading: "Integrations", lines: spec.integrations.map((d) => `- ${d}`) });
      sections.push({ heading: `Project files (${files.length})`, lines: files.length ? files.map((f) => `${f.path} (${(Buffer.byteLength(f.content) / 1024).toFixed(1)} KB)`) : ["No files yet — build the project to generate source files."] });
      const latest = builds[0];
      if (latest) {
        sections.push({ heading: "Latest build", lines: [`Status: ${latest.status} · ${latest.durationMs}ms · preview v${latest.previewVersion}`, ...(latest.diagnostics || []).map((d) => `${d.severity === "error" ? "ERROR" : "WARN"} ${d.file || "project"}${d.line ? `:${d.line}` : ""} — ${d.message}`)] });
      }
      if (project.repositoryFullName) sections.push({ heading: "Repository", lines: [`GitHub: ${project.repositoryFullName}${project.repositoryUrl ? ` (${project.repositoryUrl})` : ""}`] });
      if (project.deploymentUrl) sections.push({ heading: "Deployment", lines: [`Live URL (Vercel-verified READY): ${project.deploymentUrl}`] });

      const pdf = buildPdfBuffer(title, `${project.name} · ${project.stack.toUpperCase()} · ${project.repositoryFullName || "local NEXLY project"}`, sections);
      const name = `${project.name.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "nexly-project"}-report.pdf`;
      const [asset] = await db.insert(projectAssets).values({
        projectId: id, userId: user.id, kind: "pdf", name, mime: "application/pdf",
        prompt: null, dataBase64: pdf.toString("base64"), sizeBytes: pdf.length,
      }).returning();
      await recordAudit(user.id, id, "asset.pdf_generated", { files: files.length });
      return Response.json({ asset: { id: asset.id, kind: asset.kind, name: asset.name, mime: asset.mime, prompt: asset.prompt, sizeBytes: asset.sizeBytes, createdAt: asset.createdAt } }, { status: 201 });
    }

    return Response.json({ error: "Unknown asset kind. Use \"image\" or \"pdf\"." }, { status: 400 });
  } catch (error) { return apiErrorResponse(error); }
}
