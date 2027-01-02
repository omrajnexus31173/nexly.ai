import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { hasExistingBuildOutput, eventStartsBuild, initialWorkspaceMode, readTemplatePrefill } from "../src/lib/workspace-preview.ts";
import { UNTITLED_PROJECT_NAME, deriveProjectTitle, isUntitledProjectName } from "../src/lib/project-title.ts";

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const exists = async (path: string) => { try { await read(path); return true; } catch { return false; } };

// ---------- Scenario 3/12: preview hidden on new project, shown for built ones ----------

test("new conversation project has NO existing build output (preview stays hidden)", () => {
  assert.equal(hasExistingBuildOutput({ fileCount: 0, buildCount: 0, previewVersion: 0 }), false);
});

test("existing built projects reopen WITH preview (files, builds, or preview version)", () => {
  assert.equal(hasExistingBuildOutput({ fileCount: 3, buildCount: 0, previewVersion: 0 }), true);
  assert.equal(hasExistingBuildOutput({ fileCount: 0, buildCount: 1, previewVersion: 0 }), true);
  assert.equal(hasExistingBuildOutput({ fileCount: 0, buildCount: 0, previewVersion: 2 }), true);
});

// ---------- Scenarios 6/7/8: mode selection & ordinary messages never reveal ----------

test("ordinary conversation events NEVER start a build (incl. read-only tool calls)", () => {
  for (const type of ["status", "model", "delta", "final", "tool", "fallback", "error", "plan"]) {
    assert.equal(eventStartsBuild({ type }), false, `${type} must not reveal preview`);
  }
  assert.equal(eventStartsBuild({ type: "done" }), false);
  assert.equal(eventStartsBuild({ type: "done", changedPaths: [] }), false);
});

test("actual generation events DO start a build (diff / build / done-with-changes)", () => {
  assert.equal(eventStartsBuild({ type: "diff" }), true);
  assert.equal(eventStartsBuild({ type: "build" }), true);
  assert.equal(eventStartsBuild({ type: "done", changedPaths: ["src/App.tsx"] }), true);
});

// ---------- Scenario 4/5/11: modes ----------

test("initial mode: built projects and brand-new conversations start in Chat", () => {
  assert.equal(initialWorkspaceMode({ fileCount: 5, buildCount: 2, previewVersion: 3, messageCount: 9 }), "chat");
  assert.equal(initialWorkspaceMode({ fileCount: 0, buildCount: 0, previewVersion: 0, messageCount: 0 }), "chat");
});

test("initial mode: legacy started-but-unbuilt projects (plan-first) keep Build", () => {
  assert.equal(initialWorkspaceMode({ fileCount: 0, buildCount: 0, previewVersion: 0, messageCount: 2 }), "build");
});

// ---------- Template prefill (landing cards) ----------

test("readTemplatePrefill parses landing params and ignores plain visits", () => {
  assert.equal(readTemplatePrefill(""), null);
  assert.equal(readTemplatePrefill("?foo=bar"), null);
  const p = readTemplatePrefill("?prompt=Build%20a%20shop&name=My%20Shop&stack=next");
  assert.deepEqual(p, { prompt: "Build a shop", name: "My Shop", stack: "next" });
  assert.deepEqual(readTemplatePrefill("prompt=Hi"), { prompt: "Hi", name: null, stack: null });
});

// ---------- Automatic project naming ----------

test("deriveProjectTitle strips imperatives, caps length, falls back safely", () => {
  assert.equal(deriveProjectTitle("Build a todo list app"), "Todo list app");
  assert.equal(deriveProjectTitle("create an online bookstore for rare books"), "Online bookstore for rare books");
  assert.equal(deriveProjectTitle("  hello   world  "), "Hello world");
  assert.equal(deriveProjectTitle(""), UNTITLED_PROJECT_NAME);
  assert.equal(deriveProjectTitle(null), UNTITLED_PROJECT_NAME);
  assert.equal(deriveProjectTitle("word ".repeat(30)).length <= 49, true);
});

test("placeholder detection only matches the untitled placeholder", () => {
  assert.equal(isUntitledProjectName(UNTITLED_PROJECT_NAME), true);
  assert.equal(isUntitledProjectName(""), true);
  assert.equal(isUntitledProjectName(null), true);
  assert.equal(isUntitledProjectName("Todo list app"), false);
  assert.equal(isUntitledProjectName("Untitled project "), true);
});

// ---------- Scenarios 1/2: New Project opens workspace directly, no form ----------

test("scenario 1+2: /projects/new creates via conversation mode and redirects — no setup form", async () => {
  const page = await read("src/app/projects/new/page.tsx");
  assert.doesNotMatch(page, /NewProjectForm/);
  const starter = await read("src/components/NewProjectStarter.tsx");
  assert.match(starter, /conversation: true/, "creates a bare conversation project");
  assert.match(starter, /router\.replace\([\s\S]*?`\/projects\/\$\{id\}`/, "goes straight to the workspace");
  assert.doesNotMatch(starter, /<form|What do you want to build|Project name/, "no setup form fields");
});

test("the old setup form component is deleted (single creation path remains)", async () => {
  assert.equal(await exists("src/components/NewProjectForm.tsx"), false);
  const client = await read("src/components/WorkspaceClient.tsx");
  assert.match(client, /href="\/projects\/new"/, "workspace New Project still routes through the starter");
});

// ---------- Server: conversation-mode creation is build-free ----------

test("POST /api/projects conversation mode inserts a bare project (no scaffold/build/message)", async () => {
  const src = await read("src/app/api/projects/route.ts");
  assert.match(src, /conversationCreateSchema/);
  assert.match(src, /status: "planning"/);
  assert.match(src, /planningMode: "conversation"/);
  const branchAt = src.indexOf("conversation === true");
  const scaffoldAt = src.indexOf("generateProjectFiles({ name, description, stack");
  assert.ok(branchAt > -1 && scaffoldAt > -1 && branchAt < scaffoldAt, "conversation branch precedes (and skips) generation");
  // Form path untouched: strict schema still required for non-conversation.
  assert.match(src, /const createSchema = z\.object\(\{\s*\n?\s*name: z\.string\(\)\.trim\(\)\.min\(2\)/);
});

test("agent route auto-titles only placeholder-named projects, from the first prompt", async () => {
  const src = await read("src/app/api/projects/[id]/agent/route.ts");
  assert.match(src, /isUntitledProjectName\(project\.name\)/);
  assert.match(src, /deriveProjectTitle\(prompt\)/);
});

// ---------- Scenarios 6/9/10/13: wiring in WorkspaceClient ----------

test("workspace: mode buttons are Chat/Plan/Build and clicking NEVER reveals preview", async () => {
  const src = await read("src/components/WorkspaceClient.tsx");
  assert.match(src, /\["chat", "plan", "build"\] as OperatingMode\[\]/);
  const modeButton = src.slice(src.indexOf('aria-label="Agent mode"'));
  const snippet = modeButton.slice(0, modeButton.indexOf("</div>"));
  assert.match(snippet, /onClick=\{\(\) => setMode\(item\)\}/);
  assert.doesNotMatch(snippet, /setBuildBegun|openRight/, "mode selection alone must not reveal preview");
});

test("workspace: preview latch fires only on build-execution events / Run build, and never resets", async () => {
  const src = await read("src/components/WorkspaceClient.tsx");
  assert.match(src, /eventStartsBuild\(event\)/, "SSE loop gates the latch through the pure helper");
  assert.match(src, /setBuildBegun\(true\)/);
  assert.doesNotMatch(src, /setBuildBegun\(false\)/, "latch is sticky — no flicker-off paths");
  const runBuildAt = src.indexOf("async function runBuild()");
  const latchAt = src.indexOf("setBuildBegun(true)", runBuildAt);
  assert.ok(runBuildAt > -1 && latchAt > runBuildAt && latchAt < runBuildAt + 400, "explicit Run build also latches");
});

test("workspace: preview panel + divider + mobile tabs render ONLY when revealed", async () => {
  const src = await read("src/components/WorkspaceClient.tsx");
  assert.match(src, /showPreviewPanel && <aside className="ws-right ws-side">/);
  assert.match(src, /showPreviewPanel && <div className="ws-divider"/);
  assert.match(src, /showPreviewPanel && <div className="ws-mobile-tabs">/);
  assert.match(src, /showPreviewPanel \? mobileTab : "chat"/, "mobile forced to chat while hidden");
  assert.match(src, /ws-main-conversation/, "conversation-only grid class applied while hidden");
});

test("workspace: failed/cancelled runs reload preview only when build work happened", async () => {
  const src = await read("src/components/WorkspaceClient.tsx");
  assert.match(src, /sawBuildWork \|\| \(refreshed && refreshed\.files\.length > 0\)/);
});

// ---------- Scenario 14: responsive layout rules ----------

test("responsive CSS: conversation-only single column at desktop and <=1240px", async () => {
  const css = await read("src/app/globals.css");
  assert.match(css, /\.ws-main\.ws-main-conversation \{ grid-template-columns: minmax\(0, 1fr\); \}/);
  const mediaAt = css.indexOf("@media (max-width: 1240px)");
  assert.ok(mediaAt > -1 && css.indexOf(".ws-main.ws-main-conversation", mediaAt) > mediaAt, "1240px breakpoint keeps single column");
  assert.match(css, /@media \(max-width: 880px\)[\s\S]*\.ws-mobile-tabs \{ display: flex; \}/, "mobile tab bar exists (rendered only post-reveal)");
  assert.match(css, /\.ws-chat-scroll > \*, \.ws-chat-composer > \* \{ width: 100%; max-width: 780px;/, "chat content stays capped/centered full-width");
});

// ---------- Backward compatibility ----------

test("no schema migration: beta/workspace redesign added no columns", async () => {
  const src = await read("src/db/schema.ts");
  assert.doesNotMatch(src, /untitled|conversationProject|previewVisible|buildBegun/);
});

// ---------- Premium workspace design system (visual transformation) ----------

test("premium composer: elevated box, focus ring, gradient send, segmented mode tabs", async () => {
  const css = await read("src/app/globals.css");
  const src = await read("src/components/WorkspaceClient.tsx");
  assert.match(css, /\.ws-composer-box \{[^}]*border-radius: 22px/);
  assert.match(css, /\.ws-composer-box:focus-within \{[^}]*var\(--ring\)/);
  assert.match(css, /\.ws-composer-send \{[^}]*background: var\(--brand-grad\)/);
  assert.match(css, /\.ws-mode-tab\.active \{[^}]*background: var\(--brand-grad\)/);
  assert.match(css, /--brand-grad: linear-gradient\(135deg/);
  assert.match(src, /className="ws-composer-box"/);
  assert.match(src, /className="ws-composer-input"/);
  assert.match(src, /className=\{`ws-mode-tab \$\{mode === item \? "active" : ""\}`\}/);
  // Composition survived the redesign: same handlers and aria labels.
  assert.match(src, /aria-label="Message NEXLY"/);
  assert.match(src, /aria-label="Model preference"/);
  assert.match(src, /aria-label="Attach files"/);
  assert.match(src, /onDragOver=\{onComposerDragOver\} onDrop=\{onComposerDrop\} onPaste=\{onComposerPaste\}/);
});

test("premium messages: right-aligned user bubble, branded assistant author, readable markdown", async () => {
  const css = await read("src/app/globals.css");
  const src = await read("src/components/WorkspaceClient.tsx");
  assert.match(css, /\.ws-chat-scroll > \.ws-chat-bubble\.user \{[^}]*align-self: flex-end/);
  assert.match(css, /\.ws-chat-bubble:not\(\.user\) \.ws-msg-author::before \{[^}]*background: var\(--brand-grad\)/);
  assert.match(css, /\.markdown-body \{ font-size: 14\.5px; line-height: 1\.72;/);
  assert.match(src, /ws-msg-author/);
  assert.match(src, /ws-msg-label/);
});
