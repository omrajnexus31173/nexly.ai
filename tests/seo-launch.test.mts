// Launch discoverability + feedback-channel regression tests.
// Pins: sitemap/robots contents, root metadata (base/OG/Twitter/canonical),
// landing sections that must exist for launch (multimodal, FAQ, CTA copy),
// categorized feedback templates, and the launch checklist artifact.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

// layout.tsx imports globals.css, which tsx cannot parse — stub CSS
// modules before importing it (same pattern as other suites).
import { createRequire } from "node:module";
const cjsRequire = createRequire(import.meta.url);
(cjsRequire.extensions as Record<string, unknown>)[".css"] = () => {};

const sitemap = (await import("../src/app/sitemap.ts")).default;
const robots = (await import("../src/app/robots.ts")).default;
const layout = await import("../src/app/layout.tsx");

describe("SEO plumbing", () => {
  it("sitemap lists only public pages", () => {
    const urls = sitemap().map((e) => e.url);
    assert.deepEqual(new Set(urls), new Set([
      "https://nexlyai.vercel.app/",
      "https://nexlyai.vercel.app/auth",
      "https://nexlyai.vercel.app/privacy",
      "https://nexlyai.vercel.app/terms",
    ]));
  });

  it("robots allows public pages and disallows private app areas", () => {
    const r = robots();
    const rule = Array.isArray(r.rules) ? r.rules[0] : r.rules;
    assert.equal(rule.allow, "/");
    for (const path of ["/api/", "/projects/", "/dashboard", "/settings"]) {
      assert.ok((rule.disallow as string[]).includes(path), `robots must disallow ${path}`);
    }
    assert.equal(r.sitemap, "https://nexlyai.vercel.app/sitemap.xml");
  });

  it("root metadata carries base, canonical, OG and Twitter cards", () => {
    const m = layout.metadata;
    assert.equal(m.metadataBase?.toString(), "https://nexlyai.vercel.app/");
    assert.equal(m.alternates?.canonical, "/");
    assert.equal(m.openGraph?.type, "website");
    assert.equal(m.openGraph?.siteName, "NEXLY.AI");
    assert.ok((m.openGraph?.images?.[0] as { url?: string })?.url?.includes("hero-orbit"));
    assert.equal(m.twitter?.card, "summary_large_image");
  });
});

describe("landing page launch content", () => {
  const src = readFileSync("src/app/page.tsx", "utf8");
  it("hero CTA invites to start using NEXLY AI", () => {
    assert.ok(src.includes("Start using NEXLY AI"));
  });
  it("multimodal + budget transparency section exists (real features only)", () => {
    assert.ok(src.includes('id="multimodal"'));
    assert.ok(src.includes("Scanned PDFs via OCR"));
    assert.ok(src.includes("Page-specific answers"));
    assert.ok(src.includes("Transparent budgets"));
  });
  it("FAQ covers uploads honesty (DOCX/XLSX unsupported) and costs", () => {
    assert.ok(src.includes('id="faq"'));
    assert.ok(src.includes("DOCX and XLSX are not supported yet"));
    assert.ok(src.includes("monthly budget"));
  });
});

describe("feedback channel", () => {
  it("categorized GitHub feedback template exists with privacy guardrails", () => {
    const tpl = readFileSync(".github/ISSUE_TEMPLATE/feedback.yml", "utf8");
    for (const category of ["Bug report", "Incorrect AI answer", "Document understanding problem", "Feature request"]) {
      assert.ok(tpl.includes(category), `template missing category: ${category}`);
    }
    assert.ok(tpl.includes("Do not paste private conversations"));
  });
  it("idle launch checklist artifact exists with status sections", () => {
    assert.ok(existsSync("docs/launch-checklist.md"));
    const doc = readFileSync("docs/launch-checklist.md", "utf8");
    assert.ok(doc.includes("Blocked on owner credentials"));
  });
});
