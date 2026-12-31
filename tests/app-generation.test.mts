// Regression guard for the "Build mode does not create requested apps" bug:
// creation prompts must generate the requested application kind (not rebuild
// whatever was there), unsupported prompts must honestly change nothing, and
// generated apps must render + work in a DOM — not merely compile.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { JSDOM, VirtualConsole } from "jsdom";
import { detectAppKind, detectCreationRequest, generateProjectFiles, patchProjectFiles } from "../src/lib/agent/scaffold.ts";

process.env.DATABASE_URL ||= "postgresql://postgres:postgres@127.0.0.1:5433/postgres";
process.env.SESSION_SECRET ||= "unit-test-secret";

const { assembleStaticHtml, bundleReactWorkspace } = await import("../src/lib/agent/build.ts");

async function openPreview(html: string) {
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
  await new Promise((r) => setTimeout(r, 1200));
  return { dom, errors };
}

function bodyText(dom: JSDOM): string {
  return (dom.window.document.body?.textContent || "").replace(/\s+/g, " ").trim();
}

function runtimeErrors(errors: string[]) {
  return errors.filter((e) => e.includes("ReferenceError") || e.includes("TypeError") || e.includes("escapeHtml"));
}

function clickButton(dom: JSDOM, label: string) {
  const btn = [...dom.window.document.querySelectorAll("button")].find((b) => (b.textContent || "").trim() === label);
  assert.ok(btn, `button "${label}" should exist`);
  btn.click();
}

async function tick(ms = 350) {
  await new Promise((r) => setTimeout(r, ms));
}

async function bundleFiles(files: Record<string, string>, stack: "react" | "next") {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "nexly-gen-"));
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

describe("app kind detection", () => {
  it("detects creation intents for supported app types", () => {
    assert.equal(detectCreationRequest("Create a simple calculator website"), "calculator");
    assert.equal(detectCreationRequest("make calculator"), "calculator");
    assert.equal(detectCreationRequest("build a portfolio website"), "portfolio");
    assert.equal(detectCreationRequest("landing page for my bakery"), "landing-page");
    assert.equal(detectCreationRequest("create a todo list app"), "todo");
    assert.equal(detectCreationRequest("update the calculator app theme"), null, "edit requests must not trigger replacement");
    assert.equal(detectCreationRequest("fix my todo app"), null);
    assert.equal(detectCreationRequest("change the landing page headline"), null);
    assert.equal(detectAppKind("analytics dashboard with a contact form"), "dashboard", "dashboard intent beats an incidental form mention");
    assert.equal(detectCreationRequest("add a calculator feature to the dashboard"), null);
    assert.equal(detectCreationRequest("Create a multiplayer racing game with online matchmaking"), null);
    assert.equal(detectAppKind("an analytics dashboard"), "dashboard");
    assert.equal(detectAppKind("expense tracker app"), "crud");
    assert.equal(detectAppKind("a contact form page"), "form");
    assert.equal(detectAppKind("anything else entirely"), null);
  });
});

describe("requested applications are actually generated", () => {
  it("calculator: generates source files and a working calculator UI", { timeout: 60_000 }, async () => {
    const files = generateProjectFiles({ name: "Calc App", description: "A simple calculator website with history", stack: "react", instructions: [] });
    assert.ok(files["src/App.tsx"]?.includes("calc-display"), "calculator App.tsx generated");
    assert.ok(!files["src/App.tsx"].includes("Function(") && !files["src/App.tsx"].includes("eval("), "calculator must not use Function()/eval() — the preview CSP blocks them in real browsers");
    const html = await bundleFiles(files, "react");
    const { dom, errors } = await openPreview(html);
    try {
      assert.deepEqual(runtimeErrors(errors), [], `runtime errors: ${errors.join("; ")}`);
      clickButton(dom, "7"); clickButton(dom, "×"); clickButton(dom, "8"); clickButton(dom, "=");
      await tick();
      const display = dom.window.document.querySelector(".calc-display")?.textContent?.trim();
      assert.equal(display, "56", "7 × 8 should compute to 56");
      assert.ok(bodyText(dom).includes("Recent calculations"), "history should record the calculation");
      clickButton(dom, "C"); clickButton(dom, "("); clickButton(dom, "7"); clickButton(dom, "+"); clickButton(dom, "3"); clickButton(dom, ")"); clickButton(dom, "×"); clickButton(dom, "8"); clickButton(dom, "=");
      await tick();
      assert.equal(dom.window.document.querySelector(".calc-display")?.textContent?.trim(), "80", "(7+3)×8 should compute to 80");
      clickButton(dom, "C"); clickButton(dom, "2"); clickButton(dom, "+"); clickButton(dom, "3"); clickButton(dom, "×"); clickButton(dom, "4"); clickButton(dom, "=");
      await tick();
      assert.equal(dom.window.document.querySelector(".calc-display")?.textContent?.trim(), "14", "2+3×4 should respect precedence");
      clickButton(dom, "C"); clickButton(dom, "7"); clickButton(dom, "÷"); clickButton(dom, "0"); clickButton(dom, "=");
      await tick();
      assert.equal(dom.window.document.querySelector(".calc-display")?.textContent?.trim(), "Error", "division by zero should show Error");
      clickButton(dom, "C"); clickButton(dom, "7"); clickButton(dom, "+"); clickButton(dom, "=");
      await tick();
      assert.equal(dom.window.document.querySelector(".calc-display")?.textContent?.trim(), "Error", "malformed expression should show Error");
    } finally { dom.window.close(); }
  });

  it("html calculator: generates and computes the same way", { timeout: 60_000 }, async () => {
    const files = generateProjectFiles({ name: "Calc HTML", description: "A simple calculator website", stack: "html", instructions: [] });
    assert.ok(files["app.js"]?.includes("evaluateExpression"), "html calculator logic generated");
    assert.ok(!files["app.js"].includes("Function(") && !files["app.js"].includes("eval("), "html calculator must not use Function()/eval()");
    const html = await assembleStaticHtml(files, "html");
    const { dom, errors } = await openPreview(html);
    try {
      assert.deepEqual(runtimeErrors(errors), [], `runtime errors: ${errors.join("; ")}`);
      clickButton(dom, "7"); clickButton(dom, "×"); clickButton(dom, "8"); clickButton(dom, "=");
      await tick();
      assert.equal(dom.window.document.querySelector(".calc-display")?.textContent?.trim(), "56");
    } finally { dom.window.close(); }
  });

  it("portfolio: renders the person's name and projects", { timeout: 60_000 }, async () => {
    const files = generateProjectFiles({ name: "Alex Rivers", description: "Portfolio website for a product designer", stack: "react", instructions: [] });
    const html = await bundleFiles(files, "react");
    const { dom, errors } = await openPreview(html);
    try {
      assert.deepEqual(runtimeErrors(errors), [], `runtime errors: ${errors.join("; ")}`);
      const text = bodyText(dom);
      assert.ok(text.includes("Alex Rivers"), "name should render");
      assert.ok(text.includes("Flagship project"), "seed project should render");
      assert.ok(text.includes("Selected work"), "work section should render");
      assert.ok(text.includes("Sample projects"), "seed projects must be labeled as samples, not the user's real work");
    } finally { dom.window.close(); }
  });

  it("landing page: renders hero, features, and pricing", { timeout: 60_000 }, async () => {
    const files = generateProjectFiles({ name: "Nova Studio", description: "Landing page for a simple design tool", stack: "next", instructions: [] });
    assert.ok(files["app/page.tsx"]?.includes('"use client"'), "next kind page is a client component");
    const html = await bundleFiles(files, "next");
    const { dom, errors } = await openPreview(html);
    try {
      assert.deepEqual(runtimeErrors(errors), [], `runtime errors: ${errors.join("; ")}`);
      const text = bodyText(dom);
      assert.ok(text.includes("Nova Studio"), "brand should render");
      assert.ok(text.includes("Pricing") && text.includes("$12"), "pricing plans should render");
      assert.ok(text.includes("Sample plans"), "pricing must be labeled as sample plans");
    } finally { dom.window.close(); }
  });

  it("todo: seeds tasks and adds new ones interactively", { timeout: 60_000 }, async () => {
    const files = generateProjectFiles({ name: "My Tasks", description: "A todo list app for daily chores", stack: "react", instructions: [] });
    const html = await bundleFiles(files, "react");
    const { dom, errors } = await openPreview(html);
    try {
      assert.deepEqual(runtimeErrors(errors), [], `runtime errors: ${errors.join("; ")}`);
      assert.ok(bodyText(dom).includes("Add your first task above"), "seed task should render");
      const input = dom.window.document.querySelector<HTMLInputElement>(".todo-add input");
      assert.ok(input, "task input exists");
      const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, "Water the plants");
      input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
      await tick();
      clickButton(dom, "Add task");
      await tick();
      assert.ok(bodyText(dom).includes("Water the plants"), "new task should appear after submit");
    } finally { dom.window.close(); }
  });

  it("crud and form apps render useful first screens", { timeout: 120_000 }, async () => {
    const crudFiles = generateProjectFiles({ name: "Stock Room", description: "Inventory manager CRUD app", stack: "react", instructions: [] });
    assert.ok(crudFiles["src/App.tsx"]?.includes("crud-table"), "crud App.tsx generated");
    const crudHtml = await bundleFiles(crudFiles, "react");
    const crud = await openPreview(crudHtml);
    try {
      assert.deepEqual(runtimeErrors(crud.errors), [], `crud runtime errors: ${crud.errors.join("; ")}`);
      assert.ok(bodyText(crud.dom).includes("Total records"), "crud stats should render");
    } finally { crud.dom.window.close(); }

    assert.ok(crudFiles["src/App.tsx"].includes("Sample records"), "seed records must be labeled as samples");
    const formFiles = generateProjectFiles({ name: "Contact Us", description: "A contact form page", stack: "react", instructions: [] });
    assert.ok(formFiles["src/App.tsx"].includes("(Demo form: messages are saved only in this browser.)"), "form success copy must not pretend a real submission");
    const htmlFormFiles = generateProjectFiles({ name: "Contact Us", description: "A contact form page", stack: "html", instructions: [] });
    assert.ok(Object.values(htmlFormFiles).join("\n").includes("(Demo form: messages are saved only in this browser.)"), "html form success copy must be honest");
    assert.ok(!Object.values(htmlFormFiles).join("\n").includes("Function("), "no generated app may use Function()");
    const formHtml = await bundleFiles(formFiles, "react");
    const form = await openPreview(formHtml);
    try {
      assert.deepEqual(runtimeErrors(form.errors), [], `form runtime errors: ${form.errors.join("; ")}`);
      clickButton(form.dom, "Send message");
      await tick();
      assert.ok(bodyText(form.dom).includes("Please enter your name."), "empty submit should show validation errors");
    } finally { form.dom.window.close(); }
  });
});

describe("build-mode patches are honest about what changed", () => {
  const shopFiles = () => generateProjectFiles({ name: "Unit Shop", description: "An online store for handmade goods with a cart, search, and admin dashboard.", stack: "react", instructions: [] });

  it("create intent replaces the app with the requested kind", { timeout: 60_000 }, async () => {
    const patched = patchProjectFiles(shopFiles(), "Create a simple calculator website");
    assert.ok(patched.changedPaths.includes("src/App.tsx"), "App.tsx should be replaced");
    assert.ok(patched.summary.includes("Calculator"), `summary should name the created app: ${patched.summary}`);
    const html = await bundleFiles(patched.files, "react");
    const { dom, errors } = await openPreview(html);
    try {
      assert.deepEqual(runtimeErrors(errors), [], `runtime errors: ${errors.join("; ")}`);
      clickButton(dom, "9"); clickButton(dom, "+"); clickButton(dom, "1"); clickButton(dom, "=");
      await tick();
      assert.equal(dom.window.document.querySelector(".calc-display")?.textContent?.trim(), "10", "replacement calculator should compute");
    } finally { dom.window.close(); }
  });

  it("add-feature intent inserts a pricing section into a portfolio", { timeout: 60_000 }, async () => {
    const portfolio = generateProjectFiles({ name: "Alex Rivers", description: "Portfolio website for a product designer", stack: "react", instructions: [] });
    const patched = patchProjectFiles(portfolio, "add a pricing section");
    assert.ok(patched.changedPaths.includes("src/App.tsx"), `pricing patch should change App.tsx: ${patched.summary}`);
    assert.ok(patched.files["src/App.tsx"].includes('id="pricing"'), "pricing section markup inserted");
    const html = await bundleFiles(patched.files, "react");
    const { dom, errors } = await openPreview(html);
    try {
      assert.deepEqual(runtimeErrors(errors), [], `runtime errors: ${errors.join("; ")}`);
      const text = bodyText(dom);
      assert.ok(text.includes("Pricing") && text.includes("$29"), "pricing plans should render after insertion");
    } finally { dom.window.close(); }
  });

  it("unsupported requests change nothing and say so honestly", () => {
    const before = shopFiles();
    const patched = patchProjectFiles(before, "Create a multiplayer racing game with online matchmaking and voice chat");
    assert.deepEqual(patched.changedPaths, [], "no files should be reported changed");
    assert.deepEqual(patched.files, before, "files must remain untouched");
    assert.ok(patched.summary.includes("did not change anything") || patched.summary.includes("changed nothing"), `summary must admit nothing changed: ${patched.summary}`);
    assert.ok(patched.summary.includes("built-in generator can create"), "summary should list what the built-in generator can do");
    assert.ok(patched.summary.includes("Settings"), "summary should point to provider settings");
  });
});
