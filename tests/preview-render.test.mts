// Regression guard: generated previews must actually RENDER in a DOM, not
// just bundle successfully. The escapeHtml scaffold bug produced bundles
// that compiled cleanly but crashed at runtime with a blank page — every
// other test only checked bundle bytes, so this renders the real thing.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { JSDOM, VirtualConsole } from "jsdom";
import { generateProjectFiles } from "../src/lib/agent/scaffold.ts";

// src/lib/agent/build imports the DB layer, which throws at import time
// without DATABASE_URL; the bundler tests never query, so a dummy URL works
// (same pattern as tests/security.test.mts).
process.env.DATABASE_URL ||= "postgresql://postgres:postgres@127.0.0.1:5433/postgres";
process.env.SESSION_SECRET ||= "unit-test-secret";

const { assembleStaticHtml, bundleReactWorkspace } = await import("../src/lib/agent/build.ts");

const SPEC = {
  name: "Render Shop",
  description: "An online store for handmade goods with a cart, search, and admin dashboard.",
  instructions: [] as string[],
};

async function renderPreview(html: string) {
  const errors: string[] = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", (e) => errors.push(e.message));
  const dom = new JSDOM(html, { url: "https://localhost/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc });
  await new Promise<void>((resolve) => {
    if (dom.window.document.readyState === "complete") resolve();
    else {
      dom.window.addEventListener("load", () => resolve());
      setTimeout(() => resolve(), 4000);
    }
  });
  await new Promise((r) => setTimeout(r, 1500));
  const root = dom.window.document.getElementById("root");
  const result = {
    rootChildren: root ? root.childNodes.length : -1,
    text: (dom.window.document.body?.textContent || "").trim(),
    errors,
  };
  dom.window.close();
  return result;
}

async function bundleFiles(files: Record<string, string>, stack: "react" | "next") {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "nexly-render-"));
  try {
    for (const [rel, content] of Object.entries(files)) {
      const dest = path.join(root, rel);
      await fs.mkdir(path.dirname(dest), { recursive: true });
      await fs.writeFile(dest, content, "utf8");
    }
    return await bundleReactWorkspace(root, stack);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}

function runtimeErrors(errors: string[]) {
  return errors.filter((e) => e.includes("ReferenceError") || e.includes("escapeHtml") || e.includes("TypeError"));
}

describe("generated app previews actually render", () => {
  it("react scaffold renders with visible content", { timeout: 60_000 }, async () => {
    const files = generateProjectFiles({ ...SPEC, stack: "react" });
    const html = await bundleFiles(files, "react");
    const { rootChildren, text, errors } = await renderPreview(html);
    assert.deepEqual(runtimeErrors(errors), [], `runtime errors: ${errors.join("; ")}`);
    assert.ok(rootChildren > 0, "React root should have rendered children");
    assert.ok(text.includes("Render Shop"), "app heading should be visible in preview");
  });

  it("next scaffold renders with visible content", { timeout: 60_000 }, async () => {
    const files = generateProjectFiles({ ...SPEC, stack: "next" });
    const html = await bundleFiles(files, "next");
    const { rootChildren, errors } = await renderPreview(html);
    assert.deepEqual(runtimeErrors(errors), [], `runtime errors: ${errors.join("; ")}`);
    assert.ok(rootChildren > 0, "Next preview root should have rendered children");
  });

  it("html scaffold renders with visible content", { timeout: 60_000 }, async () => {
    const files = generateProjectFiles({ ...SPEC, stack: "html" });
    const html = await assembleStaticHtml(files, "html");
    const { text, errors } = await renderPreview(html);
    assert.deepEqual(runtimeErrors(errors), [], `runtime errors: ${errors.join("; ")}`);
    assert.ok(text.includes("Render Shop"), "html app heading should render");
  });

  it("repairs legacy apps that call an undefined escapeHtml helper", { timeout: 60_000 }, async () => {
    const files = generateProjectFiles({ ...SPEC, stack: "react" });
    const broken = files["src/App.tsx"].replaceAll("{item.title}", "{escapeHtml(item.title)}");
    assert.ok(broken.includes("escapeHtml(item.title)"), "fixture should contain the legacy bug");
    const html = await bundleFiles({ ...files, "src/App.tsx": broken }, "react");
    const { rootChildren, errors } = await renderPreview(html);
    assert.deepEqual(runtimeErrors(errors), [], `runtime errors: ${errors.join("; ")}`);
    assert.ok(rootChildren > 0, "repaired legacy app should render instead of a blank page");
  });
});
