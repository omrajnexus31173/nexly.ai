// Public-launch pages: Privacy Policy + Terms must render with their
// owner-placeholder markers intact (filling those in is an owner action;
// a test failure here means someone silently dropped the markers), and the
// landing footer must link to them.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { createElement } from "react";

const privacy = (await import("../src/app/privacy/page.tsx")).default;
const terms = (await import("../src/app/terms/page.tsx")).default;

describe("launch pages", () => {
  it("Privacy Policy renders with factual data-practice sections", () => {
    const html = renderToString(createElement(privacy));
    for (const needle of ["Privacy Policy", "Usage records", "magic bytes", "HttpOnly", "TO BE COMPLETED BY THE OWNER"]) {
      assert.ok(html.includes(needle), `privacy page missing: ${needle}`);
    }
    assert.ok(html.includes("Last updated: December 30, 2026"));
  });

  it("Terms of Service renders with AI-output and BYOK sections", () => {
    const html = renderToString(createElement(terms));
    for (const needle of ["Terms of Service", "AI-generated output", "Bring-your-own-key", "Acceptable use", "TO BE COMPLETED BY THE OWNER"]) {
      assert.ok(html.includes(needle), `terms page missing: ${needle}`);
    }
  });

  it("landing footer links Privacy, Terms, and Feedback", () => {
    const src = readFileSync("src/app/page.tsx", "utf8");
    assert.ok(src.includes('href="/privacy"'));
    assert.ok(src.includes('href="/terms"'));
    assert.ok(src.includes("github.com/omrajnexus31173/nexly.ai/issues"));
  });
});
