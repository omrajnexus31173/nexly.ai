// Prompt-driven website generation: "make a website for X" must build a
// website shaped by the prompt (business type, services, menu/prices,
// colours) — not an inbuilt calculator or a generic record manager.
// Calculator still builds a calculator only when a calculator is asked for.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  detectAppKind,
  detectCreationRequest,
  generateProjectFiles,
  resolveTemplateSource,
} from "../src/lib/agent/scaffold.ts";

process.env.DATABASE_URL ||= "postgresql://postgres:postgres@127.0.0.1:5433/postgres";
process.env.SESSION_SECRET ||= "unit-test-secret";

function gen(name: string, description: string, stack = "react") {
  return generateProjectFiles({ name, description, stack: stack as never, attachments: [], instructions: [] });
}
function joined(files: Record<string, string>): string {
  return Object.values(files).join("\n");
}

describe("website intent detection", () => {
  it("plain 'make a website for X' prompts detect as website", () => {
    assert.equal(detectAppKind("make a website for my bakery"), "website");
    assert.equal(detectAppKind("create a website for our gym with membership pricing"), "website");
    assert.equal(detectAppKind("build a site for my salon"), "website");
    assert.equal(detectCreationRequest("make a website for RiseBuddy baking studio"), "website");
    assert.equal(detectCreationRequest("website for a dental clinic"), "website");
  });

  it("specific app types still win over the generic website intent", () => {
    assert.equal(detectAppKind("make a calculator app"), "calculator");
    assert.equal(detectAppKind("portfolio website for a photographer"), "portfolio");
    assert.equal(detectAppKind("landing page for my product launch"), "landing-page");
    assert.equal(detectAppKind("todo list app"), "todo");
  });

  it("template source records the website kind honestly", () => {
    const resolved = resolveTemplateSource({ description: "make a website for my bakery", stack: "react" });
    assert.equal(resolved.source, "template:website");
    assert.equal(resolved.tier, "template-starter");
  });
});

describe("prompt-shaped website generation (react)", () => {
  it("bakery prompt builds a bakery website with menu, prices and brand", () => {
    const files = gen("RiseBuddy", "make a website for RiseBuddy, a custom baking studio with cakes, menu and prices");
    const out = joined(files);
    assert.match(out, /RiseBuddy/);
    assert.match(out, /Bakery/);
    assert.match(out, /Custom Celebration Cakes/);
    assert.match(out, /Menu favourites/);
    assert.match(out, /Signature Chocolate Cake/);
    assert.match(out, /Sample content/);
    assert.match(out, /Demo form/);
    // Not a calculator, not a record manager:
    assert.doesNotMatch(out, /calc-keys/);
    assert.doesNotMatch(out, /Add Item|New Record/);
    assert.match(files["src/App.tsx"] || "", /web-hero/);
  });

  it("salon prompt builds salon services, not bakery content", () => {
    const out = joined(gen("GlowStudio", "website for GlowStudio hair salon with prices and packages"));
    assert.match(out, /Salon/);
    assert.match(out, /Haircut & Styling|Haircut/);
    assert.match(out, /Colour & Balayage/);
    assert.doesNotMatch(out, /Croissant/);
    assert.match(out, /Popular packages/, "pricing/packages request should surface the items section");
  });

  it("gym prompt includes memberships by default", () => {
    const out = joined(gen("IronWorks", "make a website for IronWorks gym"));
    assert.match(out, /Gym/);
    assert.match(out, /Memberships/);
    assert.match(out, /Personal Training/);
  });

  it("colour words in the prompt drive the palette tokens", () => {
    const files = gen("BlueWave", "make a blue website for my swimming coaching classes");
    const css = files["src/styles.css"] || "";
    assert.match(css, /--primary: #2563eb/);
  });

  it("unknown business types still get a complete business website", () => {
    const out = joined(gen("FixIt", "make a website for FixIt home repairs"));
    assert.match(out, /FixIt/);
    assert.match(out, /What we do/);
    assert.match(out, /Contact \{site\.name\}/, "contact section is branded with the business name");
    assert.match(out, /Sample reviews/);
  });
});

describe("prompt-shaped website generation (static html)", () => {
  it("html stack builds a static website page, not a record manager", () => {
    const files = gen("RiseBuddy", "make a website for RiseBuddy bakery", "html");
    const html = files["index.html"] || "";
    assert.match(html, /RiseBuddy/);
    assert.match(html, /Bakery/);
    assert.match(html, /Menu favourites/);
    assert.match(html, /web-form/);
    assert.doesNotMatch(html, /Add Item|sidebar/);
  });
});

describe("calculator only when asked", () => {
  it("calculator prompt still builds the working calculator", () => {
    const files = gen("Calc", "make a calculator app");
    const out = joined(files);
    assert.match(out, /calc-keys/);
    assert.doesNotMatch(out, /web-hero/);
  });
});
