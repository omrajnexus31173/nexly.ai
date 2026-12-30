import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildPdfBuffer } from "../src/lib/assets/pdf.ts";

describe("buildPdfBuffer", () => {
  it("emits a structurally valid single-page PDF", () => {
    const buf = buildPdfBuffer("Report (Q1) \\ draft", "sub — title", [
      { heading: "Overview", lines: ["Hello NEXLY world."] },
    ]);
    const text = buf.toString("latin1");
    assert.ok(text.startsWith("%PDF-1.4"));
    assert.ok(text.trimEnd().endsWith("%%EOF"));
    const match = text.match(/startxref\n(\d+)/);
    assert.ok(match, "startxref present");
    assert.equal(text.slice(Number(match![1]), Number(match![1]) + 4), "xref");
    assert.ok(text.includes("/Type /Catalog"));
    assert.ok(text.includes("/Type /Pages"));
  });

  it("escapes PDF string delimiters and wraps long lines", () => {
    const long = "word ".repeat(80).trim();
    const buf = buildPdfBuffer("T", "S", [
      { heading: "Long", lines: [long, "parens (like this) and backslash \\ here"] },
    ]);
    const text = buf.toString("latin1");
    assert.ok(text.includes("parens \\(like this\\)"));
    assert.ok(text.includes("/Type /Page"));
  });

  it("paginates long documents", () => {
    const lines = Array.from({ length: 400 }, (_, i) => `Line ${i + 1}: generated filler content for pagination checking purposes only.`);
    const buf = buildPdfBuffer("Long Report", "many pages", [{ heading: "Body", lines }]);
    const text = buf.toString("latin1");
    const pageCount = (text.match(/\/Type \/Page[^s]/g) || []).length;
    assert.ok(pageCount >= 5, `expected >=5 pages, got ${pageCount}`);
  });
});
