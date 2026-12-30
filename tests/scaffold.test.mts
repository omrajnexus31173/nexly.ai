import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createDevelopmentPlan, createSpecification, generateProjectFiles, patchProjectFiles } from "../src/lib/agent/scaffold.ts";
import type { SupportedStack } from "../src/lib/types.ts";

const ENTRY_FILES: Record<SupportedStack, string> = {
  react: "src/main.tsx",
  next: "app/page.tsx",
  html: "index.html",
  node: "server/index.mjs",
};

describe("deterministic project generation", () => {
  for (const stack of Object.keys(ENTRY_FILES) as SupportedStack[]) {
    it(`generates a ${stack} entry file and package manifest`, () => {
      const files = generateProjectFiles({
        name: "Unit Shop",
        description: "An online store for handmade goods with a cart, search, and admin dashboard.",
        stack,
        instructions: [],
      });
      assert.ok(files[ENTRY_FILES[stack]], `${stack} entry ${ENTRY_FILES[stack]} missing; got ${Object.keys(files).join(", ")}`);
      assert.ok(files["package.json"], "package.json generated");
      assert.ok(Object.keys(files).length >= 5, "project has multiple files");
    });
  }

  it("builds a specification with features from the description", () => {
    const spec = createSpecification({
      name: "Unit Shop",
      description: "An online store for handmade goods with a cart, search, and admin dashboard.",
      stack: "react",
      instructions: ["keep it minimal"],
    });
    assert.ok(spec.coreFeatures.length >= 3);
    assert.equal(spec.stack, "react");
  });

  it("produces a multi-phase development plan", () => {
    const spec = createSpecification({ name: "X", description: "A booking app for clinics with scheduling and reminders.", stack: "react", instructions: [] });
    const plan = createDevelopmentPlan(spec) as { steps?: unknown[] };
    assert.ok(Array.isArray(plan.steps) && plan.steps.length >= 3);
  });

  it("patches files without mutating the input map", () => {
    const files = generateProjectFiles({ name: "Unit Shop", description: "A store with products and cart.", stack: "react", instructions: [] });
    const snapshot = { ...files };
    const result = patchProjectFiles(files, "rename the heading to Nova Studio and switch accent to emerald green");
    assert.deepEqual(files, snapshot, "input map must not be mutated");
    assert.ok(result.files["src/main.tsx"] || result.files[Object.keys(result.files)[0]]);
    assert.ok(typeof result.summary === "string" && result.summary.length > 0);
  });
});
