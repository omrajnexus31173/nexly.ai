import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { and, desc, eq } from "drizzle-orm";
import * as esbuild from "esbuild";
import { db } from "@/db";
import { projectBuilds, projects, type Project } from "@/db/schema";
import { getProjectFiles } from "@/lib/projects";
import { safeProjectPath } from "@/lib/security";
import { artifactStorageBackend, getArtifactStorage } from "@/lib/storage";
import type { BuildResult, Diagnostic, SupportedStack } from "@/lib/types";

const ALLOWED_DEPENDENCIES = new Set(["react", "react-dom", "lucide-react"]);
const APPROVED_PACKAGE_FILES: Record<string, string> = {
  react: "react/index.js",
  "react/jsx-runtime": "react/jsx-runtime.js",
  "react/jsx-dev-runtime": "react/jsx-dev-runtime.js",
  "react-dom": "react-dom/index.js",
  "react-dom/client": "react-dom/client.js",
  "lucide-react": "lucide-react/dist/esm/lucide-react.mjs",
};
// Build staging is scratch space: source files live in PostgreSQL and are
// re-materialised into a fresh OS-temp directory for every build, then deleted.
// This keeps builds safe on ephemeral serverless filesystems (Vercel) where a
// cwd-relative workspace would vanish between invocations. Compiled preview
// artifacts persist via the storage adapter (Supabase Storage in production,
// local folder in development) — see src/lib/storage.ts.
const LEGACY_BUILDS_ROOT = path.join(process.cwd(), ".nexly-builds");

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function inlineJavaScript(code: string) {
  return code.replace(/<\/script>/gi, "<\\/script>");
}

// esbuild reports locations relative to cwd or absolute depending on platform;
// normalise them to clean project-relative paths for diagnostics/repair.
function toProjectRelative(root: string, file: string): string {
  const absolute = path.isAbsolute(file) ? file : path.resolve(process.cwd(), file);
  const relative = path.relative(root, absolute);
  if (relative && !relative.startsWith("..")) return relative.split(path.sep).join("/");
  return file.replace(root, "").replace(/^\/+/, "");
}

async function writeIsolatedWorkspace(projectId: string, fileMap: Record<string, string>) {
  const safeId = projectId.replace(/[^a-zA-Z0-9-]/g, "");
  const root = await fs.mkdtemp(path.join(os.tmpdir(), `nexly-build-${safeId}-`));
  for (const [rawPath, content] of Object.entries(fileMap)) {
    const clean = safeProjectPath(rawPath);
    if (!clean) continue;
    const destination = path.resolve(root, clean);
    if (!destination.startsWith(path.resolve(root) + path.sep)) continue;
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.writeFile(destination, content, "utf8");
  }
  return root;
}

// Legacy scaffolds shipped two runtime bugs in the generated app:
//  1. A server-side escapeHtml helper baked into JSX as runtime calls
//     ({escapeHtml(item.title)}) — crashes with "escapeHtml is not defined".
//  2. Runtime references to `category`, which only existed at scaffold time.
// React already escapes text children, and every generated data.ts config
// carries its category, so when a file exhibits either bug without defining
// the name itself, repair it in the throwaway build workspace. Files that
// define/import these names are left untouched.
async function repairLegacyScaffoldBugs(root: string) {
  const walk = async (dir: string): Promise<string[]> => {
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    const out: string[] = [];
    for (const entry of entries) {
      if (entry.name === "node_modules" || entry.name === ".nexly-preview-output") continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...await walk(full));
      else if (/\.(ts|tsx|js|jsx|mjs)$/.test(entry.name)) out.push(full);
    }
    return out;
  };
  for (const file of await walk(root)) {
    const source = await fs.readFile(file, "utf8").catch(() => null);
    if (!source) continue;
    let repaired = source;
    if (source.includes("escapeHtml(") && !/function\s+escapeHtml|(?:const|let|var)\s+escapeHtml|import[^;\n]*escapeHtml/.test(source)) {
      repaired = repaired.replace(/\{\s*escapeHtml\(([^()]*(?:\([^()]*\)[^()]*)*)\)\s*\}/g, "{$1}");
    }
    if (/\bcategory\s*===/.test(repaired) && !/(?:const|let|var)\s+category\b/.test(repaired) && /import\s*\{[^}]*\bconfig\b[^}]*\}\s*from/.test(repaired)) {
      const imports = [...repaired.matchAll(/^import[\s\S]*?;$/gm)];
      const insertAt = imports.length ? imports[imports.length - 1].index + imports[imports.length - 1][0].length : 0;
      repaired = `${repaired.slice(0, insertAt)}\nconst category = config.category;\n${repaired.slice(insertAt)}`;
    }
    if (repaired !== source) await fs.writeFile(file, repaired, "utf8");
  }
}

export async function bundleReactWorkspace(root: string, stack: SupportedStack) {
  await repairLegacyScaffoldBugs(root);
  const entry = stack === "next" ? path.join(root, "app/page.tsx") : path.join(root, "src/main.tsx");
  let virtualEntry = entry;
  if (stack === "next") {
    virtualEntry = path.join(root, ".nexly-preview-entry.tsx");
    const exists = await fs.stat(entry).catch(() => null);
    if (!exists) throw new Error("app/page.tsx is required for a Next.js preview");
    await fs.writeFile(
      virtualEntry,
      `import React from "react";\nimport { createRoot } from "react-dom/client";\nimport Page from "./app/page.tsx";\nimport "./app/globals.css";\ncreateRoot(document.getElementById("root")!).render(<React.StrictMode><Page /></React.StrictMode>);\n`,
      "utf8"
    );
  }
  const result = await esbuild.build({
    entryPoints: [virtualEntry],
    outdir: path.join(root, ".nexly-preview-output"),
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    target: ["es2020"],
    jsx: "automatic",
    jsxImportSource: "react",
    metafile: true,
    nodePaths: [path.join(process.cwd(), "node_modules")],
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [
      {
        name: "nexly-allowlist",
        setup(build) {
          build.onResolve({ filter: /^[^./]/ }, (args) => {
            if (args.importer.includes(`${path.sep}node_modules${path.sep}`)) return undefined;
            const packageName = args.path.startsWith("@") ? args.path.split("/").slice(0, 2).join("/") : args.path.split("/")[0];
            const relativeEntry = APPROVED_PACKAGE_FILES[args.path];
            if (!ALLOWED_DEPENDENCIES.has(packageName) || !relativeEntry) {
              return { errors: [{ text: `Import "${args.path}" is not in the approved preview sandbox (react, react-dom, lucide-react only).` }] };
            }
            return { path: path.join(process.cwd(), "node_modules", relativeEntry) };
          });
        },
      },
    ],
  });
  const jsFile = result.outputFiles?.find((file) => file.path.endsWith(".js"));
  const cssFile = result.outputFiles?.find((file) => file.path.endsWith(".css"));
  const js = jsFile?.text ?? "";
  const css = cssFile?.text ?? "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>NEXLY Live Preview</title><style>${css.replace(/<\/style>/gi, "<\\/style>")}</style></head><body><div id="root"></div><script>${inlineJavaScript(js)}</script></body></html>`;
}

export async function assembleStaticHtml(fileMap: Record<string, string>, stack: SupportedStack): Promise<string> {
  if (stack === "html") {
    let html = fileMap["index.html"] || "<!doctype html><html><body><h1>Preview not yet generated</h1></body></html>";
    const css = fileMap["styles.css"] ? `<style>${fileMap["styles.css"].replace(/<\/style>/gi, "<\\/style>")}</style>` : "";
    const js = fileMap["app.js"] ? `<script>${inlineJavaScript(fileMap["app.js"])}</script>` : "";
    if (fileMap["styles.css"]) html = html.replace(/<link[^>]+styles\.css[^>]*\/?>/i, css);
    else html = html.replace(/<\/head>/i, `${css}</head>`);
    if (fileMap["app.js"]) html = html.replace(/<script[^>]+app\.js[^>]*><\/script>/i, js);
    else html = html.replace(/<\/body>/i, `${js}</body>`);
    if (fileMap["app.js"]) new Function(fileMap["app.js"]);
    return html;
  }
  if (stack === "node") {
    const html = fileMap["public/index.html"] || "<!doctype html><html><body><h1>Node.js service</h1></body></html>";
    if (fileMap["server/index.mjs"]) {
      await esbuild.transform(fileMap["server/index.mjs"], { loader: "js", target: "node20" });
    }
    return html;
  }
  throw new Error("Unsupported preview stack");
}

function validateDependencies(fileMap: Record<string, string>): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const pkgRaw = fileMap["package.json"];
  if (!pkgRaw) return diagnostics;
  try {
    const pkg = JSON.parse(pkgRaw) as { dependencies?: Record<string, string> };
    for (const dep of Object.keys(pkg.dependencies || {})) {
      if (!ALLOWED_DEPENDENCIES.has(dep)) {
        diagnostics.push({ file: "package.json", message: `Dependency "${dep}" is not installed in the isolated execution sandbox`, severity: "warning" });
      }
    }
  } catch (error) {
    diagnostics.push({ file: "package.json", message: `Invalid package.json: ${error instanceof Error ? error.message : String(error)}`, severity: "error" });
  }
  return diagnostics;
}

export async function runProjectBuild(project: Project, fileMapOverride?: Record<string, string>): Promise<BuildResult> {
  const startTime = Date.now();
  const files = fileMapOverride ?? Object.fromEntries((await getProjectFiles(project.id)).map((f) => [f.path, f.content]));
  const diagnostics: Diagnostic[] = [];
  const logs: string[] = [`[nexly/builder] Stack: ${project.stack}`, `[nexly/builder] Files: ${Object.keys(files).length}`];
  const stack = project.stack as SupportedStack;

  if (!Object.keys(files).length) {
    return { status: "failed", output: "Project has no source files.", diagnostics: [{ message: "No source files found", severity: "error" }], durationMs: Date.now() - startTime, previewVersion: project.previewVersion };
  }

  diagnostics.push(...validateDependencies(files));
  let previewHtml: string | undefined;
  const root = await writeIsolatedWorkspace(project.id, files);
  logs.push(`[nexly/builder] Workspace staged in isolated temp dir (source of truth: PostgreSQL)`);

  try {
    if (stack === "react" || stack === "next") {
      logs.push("[nexly/builder] Bundling browser application with esbuild (no network, no shell commands)...");
      previewHtml = await bundleReactWorkspace(root, stack);
      logs.push(`[nexly/builder] Bundle complete: ${(Buffer.byteLength(previewHtml) / 1024).toFixed(1)} KB HTML`);
    } else if (stack === "html" || stack === "node") {
      logs.push("[nexly/builder] Validating static assets and JavaScript syntax...");
      previewHtml = await assembleStaticHtml(files, stack);
      logs.push(`[nexly/builder] Preview artifact assembled: ${(Buffer.byteLength(previewHtml) / 1024).toFixed(1)} KB`);
    } else {
      throw new Error(`Unsupported stack: ${stack}`);
    }
    if (diagnostics.some((d) => d.severity === "error")) {
      return { status: "failed", output: logs.join("\n"), diagnostics, durationMs: Date.now() - startTime, previewVersion: project.previewVersion };
    }
    const nextVersion = project.previewVersion + 1;
    let previewStored = false;
    try {
      await getArtifactStorage().putPreview(project.userId, project.id, nextVersion, previewHtml);
      previewStored = true;
      logs.push(`[nexly/builder] Preview artifact persisted (v${nextVersion}, ${artifactStorageBackend()} storage)`);
    } catch (storageError) {
      const storageMessage = storageError instanceof Error ? storageError.message : String(storageError);
      logs.push(`[nexly/builder] WARNING: preview artifact could not be stored (${storageMessage}). Source files are safe in PostgreSQL; rebuild to regenerate the preview.`);
    }
    logs.push(`[nexly/builder] Build successful in ${Date.now() - startTime}ms · preview v${nextVersion}`);
    return { status: "success", output: logs.join("\n"), diagnostics, durationMs: Date.now() - startTime, previewVersion: nextVersion, previewHtml, previewStored };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logs.push(`[nexly/builder] ERROR: ${message}`);
    const errObject = error as { errors?: Array<{ text: string; location?: { file: string; line: number } }> };
    for (const item of errObject.errors || []) {
      const displayFile = item.location?.file ? toProjectRelative(root, item.location.file) : undefined;
      diagnostics.push({ file: displayFile, line: item.location?.line, message: item.text, severity: "error" });
      logs.push(`  ${displayFile || "source"}:${item.location?.line || "?"} ${item.text}`);
    }
    if (!diagnostics.some((d) => d.severity === "error")) {
      diagnostics.push({ message, severity: "error" });
    }
    return { status: "failed", output: logs.join("\n"), diagnostics, durationMs: Date.now() - startTime, previewVersion: project.previewVersion };
  } finally {
    await fs.rm(root, { recursive: true, force: true }).catch(() => {});
  }
}

export async function persistBuildResult(userId: string, projectId: string, result: BuildResult) {
  const [record] = await db
    .insert(projectBuilds)
    .values({
      userId,
      projectId,
      status: result.status,
      output: result.output,
      diagnostics: result.diagnostics,
      durationMs: result.durationMs,
      previewVersion: result.previewVersion,
    })
    .returning();
  const [updated] = await db
    .update(projects)
    .set({
      lastBuildStatus: result.status,
      previewVersion: result.previewVersion,
      knownIssues: result.diagnostics.filter((d) => d.severity === "error").map((d) => d.message),
      updatedAt: new Date(),
    })
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
    .returning();
  return { record, project: updated };
}

export async function getLatestPreviewHtml(userId: string, projectId: string): Promise<string | null> {
  const [project] = await db.select().from(projects).where(eq(projects.id, projectId)).limit(1);
  if (!project) return null;
  try {
    const stored = await getArtifactStorage().getPreview(userId, projectId, project.previewVersion);
    if (stored) return stored;
  } catch {
    // Storage backend unavailable (e.g. dev without config): fall through to
    // the legacy local artifact, then to a rebuild from PostgreSQL sources.
  }
  const safeId = projectId.replace(/[^a-zA-Z0-9-]/g, "");
  const legacy = await fs.readFile(path.join(LEGACY_BUILDS_ROOT, safeId, "index.html"), "utf8").catch(() => null);
  if (legacy) return legacy;
  const fileMap = Object.fromEntries((await getProjectFiles(projectId)).map((f) => [f.path, f.content]));
  const result = await runProjectBuild(project, fileMap);
  if (result.status === "success" && result.previewHtml) {
    await persistBuildResult(project.userId, projectId, result);
    return result.previewHtml;
  }
  return null;
}

export async function getRecentBuild(projectId: string) {
  const [build] = await db.select().from(projectBuilds).where(eq(projectBuilds.projectId, projectId)).orderBy(desc(projectBuilds.createdAt)).limit(1);
  return build ?? null;
}
