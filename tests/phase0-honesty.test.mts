// Phase 0 honesty regressions (audit defects):
//  1. Dark-mode patch reported success but changed zero bytes (CRUD CSS had no
//     theme variables). Patcher must verify actual byte changes before claiming.
//  2. Patch claims on stylesheets without theme variables must be honest no-ops.
//  3. Fake dashboard metrics ("+12.4% this month", "On track") hard-coded as fact.
//  4. False persistence claim ("Changes persist locally in this preview") while
//     preview storage throws; sample data must be labelled as such.
//  5. Misleading feature claims in specs/plans (checkout, persistence, realtime).
//  6. Responsive nav hidden at small widths (sidebar / landing / portfolio).
//  7. Generation tier must classify template starters honestly (no guessing).
//  8. Targeted patches must not destroy user code (marker preservation).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createDevelopmentPlan,
  createSpecification,
  generateProjectFiles,
  patchProjectFiles,
  resolveTemplateSource,
} from "../src/lib/agent/scaffold.ts";
import { projectGenerationTier } from "../src/lib/agent/tiers.ts";

process.env.DATABASE_URL ||= "postgresql://postgres:postgres@127.0.0.1:5433/postgres";
process.env.SESSION_SECRET ||= "unit-test-secret";

function gen(description: string, stack = "react") {
  return generateProjectFiles({
    name: "AuditApp",
    description,
    stack: stack as never,
    attachments: [],
    instructions: [],
  });
}

function joined(files: Record<string, string>): string {
  return Object.values(files).join("\n");
}

function cssOf(files: Record<string, string>): string {
  const path = Object.keys(files).find((p) => p.endsWith(".css"));
  assert.ok(path, "expected a css file");
  return files[path];
}

describe("patcher verifies real byte changes (false-success regression)", () => {
  it("dark-mode patch on a CRUD/ecommerce app actually changes the stylesheet", () => {
    const files = gen("online store with products, cart and checkout");
    const cssPath = Object.keys(files).find((p) => p.endsWith(".css"))!;
    const before = files[cssPath];
    const result = patchProjectFiles(files, "switch the app to dark mode");
    assert.ok(result.changedPaths.includes(cssPath), `css should be reported changed, summary: ${result.summary}`);
    assert.notEqual(result.files[cssPath], before, "css bytes must actually change");
    assert.ok(result.files[cssPath].includes("--bg: #0E1017"), "dark bg token applied");
    assert.match(result.summary, /dark theme/i);
  });

  it("dark-mode patch on a stylesheet without theme variables honestly changes nothing", () => {
    const files = {
      "src/App.tsx": "export default function App() { return <h1>Plain</h1>; }",
      "src/index.css": "body { color: #111111; background: #ffffff; }",
    };
    const result = patchProjectFiles(files, "enable dark mode");
    assert.ok(!result.changedPaths.includes("src/index.css"), "no css change may be claimed");
    assert.match(result.summary, /does not define theme variables|no theme color variables/i);
    assert.doesNotMatch(result.summary, /Applied dark theme/);
  });

  it("re-applying the same theme is reported as already-in-effect, not a fresh change", () => {
    const files = gen("online store with products and cart");
    const once = patchProjectFiles(files, "switch to dark mode");
    assert.ok(once.changedPaths.length > 0);
    const twice = patchProjectFiles(once.files, "switch to dark mode");
    const cssPath = Object.keys(files).find((p) => p.endsWith(".css"))!;
    assert.ok(!twice.changedPaths.includes(cssPath), "second identical patch must not claim a css change");
    assert.match(twice.summary, /already in effect|does not define|no .* applied/i);
  });

  it("heading rename is only claimed when the heading bytes change", () => {
    const files = gen("online store with products and cart");
    const appPath = Object.keys(files).find((p) => p.endsWith("App.tsx"))!;
    const current = files[appPath].match(/const heading = "([^"]*)"/)?.[1] || files[appPath].match(/<h1[^>]*>([^<{]*)<\/h1>/)?.[1]?.trim();
    assert.ok(current, "generated app should expose a heading (const or literal h1)");
    const same = patchProjectFiles(files, `rename the heading to ${current}`);
    assert.ok(!same.changedPaths.includes(appPath), "renaming to the same value must be a no-op");

    const renamed = patchProjectFiles(files, "rename the heading to Spring Boutique");
    assert.ok(renamed.changedPaths.includes(appPath), "real rename must be applied to App.tsx");
    assert.ok(renamed.files[appPath].includes("Spring Boutique"));
    assert.match(renamed.summary, /Updated heading/);
  });

  it("targeted theme patch preserves user code in App.tsx", () => {
    const files = gen("online store with products and cart");
    const appPath = Object.keys(files).find((p) => p.endsWith("App.tsx"))!;
    files[appPath] = "// USER-MARKER-999 do not delete\n" + files[appPath];
    const result = patchProjectFiles(files, "switch to dark mode");
    assert.ok(result.files[appPath].includes("USER-MARKER-999"), "user marker must survive a targeted patch");
  });
});

describe("fake metrics removed; charts derive from sample records", () => {
  const fakePatterns = [/\+12\.4%/, /\+8\.2%/, /On track/, /Performance Snapshot/];

  it("generic SaaS-style app shows no fabricated deltas and derives bars from items", () => {
    const out = joined(gen("subscription analytics workspace with records and reports"));
    for (const pattern of fakePatterns) assert.doesNotMatch(out, pattern, `fake metric ${pattern} must be gone`);
    assert.match(out, /Sample data/);
    assert.match(out, /Record Values/);
    assert.match(out, /items\.slice\(0, 10\)/, "chart bars must derive from the actual records");
    assert.doesNotMatch(out, /\[38, 52, 46/, "hard-coded chart arrays must be gone");
  });

  it("dashboard-kind app shows no fabricated status deltas", () => {
    const out = joined(gen("admin dashboard for operations"));
    for (const pattern of fakePatterns) assert.doesNotMatch(out, pattern);
    assert.match(out, /Sample data/);
  });
});

describe("sample-data labelling and truthful persistence copy", () => {
  it("no generated variant claims changes persist locally", () => {
    const variants = [
      gen("online store with products and cart"),
      gen("collaborative planning tool for neighborhood clubs"),
      gen("personal to-do list with tasks"),
      gen("contact form for a small business", "html"),
      gen("team workspace records board", "html"),
    ];
    for (const files of variants) {
      assert.doesNotMatch(joined(files), /Changes persist locally/, "false persistence claim must be gone");
    }
  });

  it("generated apps label their data as sample/session-only", () => {
    assert.match(joined(gen("collaborative planning tool for neighborhood clubs")), /Sample data/);
    assert.match(joined(gen("team workspace records board", "html")), /Sample data/);
    assert.match(joined(gen("online store with products and cart")), /Sample/);
  });
});

describe("specs and plans make no misleading feature claims", () => {
  const forbidden = /persistent local|local persistence|real[- ]time|live chat|secure checkout|process payments|user accounts|sign[- ]in with|role-based permissions/i;

  it("ecommerce spec features promise only what the starter builds", () => {
    const spec = createSpecification({ name: "ShopKart", description: "ecommerce store", stack: "react", instructions: [] });
    assert.doesNotMatch(JSON.stringify(spec.coreFeatures), forbidden);
    const plan = createDevelopmentPlan(spec);
    assert.doesNotMatch(JSON.stringify(plan), forbidden);
  });

  it("every spec category avoids forbidden claims", () => {
    for (const description of ["college management portal", "social community app", "SaaS analytics platform", "booking and scheduling service"]) {
      const spec = createSpecification({ name: "Probe", description, stack: "react", instructions: [] });
      assert.doesNotMatch(JSON.stringify(spec.coreFeatures), forbidden, description);
      assert.ok(spec.coreFeatures.length >= 3);
    }
  });
});

describe("responsive navigation stays reachable at small widths", () => {
  it("generic app sidebar is not display:none under the mobile breakpoint", () => {
    const css = cssOf(gen("collaborative planning tool for neighborhood clubs"));
    assert.doesNotMatch(css, /\.sidebar\s*\{\s*display:\s*none/);
    assert.match(css, /\.nav\s*\{\s*flex-direction:\s*row/);
  });

  it("landing-page nav is not hidden on mobile", () => {
    const files = gen("marketing landing page for a coffee subscription");
    const css = cssOf(files);
    assert.doesNotMatch(css, /\.land-nav nav\s*\{\s*display:\s*none/);
  });

  it("portfolio nav is not hidden on mobile", () => {
    const files = gen("personal portfolio website for a designer");
    const css = cssOf(files);
    assert.doesNotMatch(css, /\.pf-nav nav\s*\{\s*display:\s*none/);
  });
});

describe("honest generation-tier classification", () => {
  it("resolveTemplateSource names the actual template used", () => {
    assert.deepEqual(
      resolveTemplateSource({ description: "a calculator app", stack: "react" }),
      { source: "template:calculator", tier: "template-starter", kind: "calculator" },
    );
    assert.equal(resolveTemplateSource({ description: "quantum blockchain platform", stack: "react" }).source, "template:generic");
    assert.equal(resolveTemplateSource({ description: "calculator", stack: "node" }).source, "template:generic");
  });

  it("projectGenerationTier derives tiers only from recorded sources", () => {
    assert.equal(projectGenerationTier("template:crud"), "template-starter");
    assert.equal(projectGenerationTier("template:generic"), "template-starter");
    assert.equal(projectGenerationTier("provider:openai/gpt-5"), "ai-generated");
    assert.equal(projectGenerationTier("ai:claude"), "ai-generated");
    assert.equal(projectGenerationTier(""), "");
    assert.equal(projectGenerationTier(null), "");
    assert.equal(projectGenerationTier(undefined), "");
    assert.equal(projectGenerationTier("something-else"), "");
  });
});
