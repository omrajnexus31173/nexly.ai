// Streaming Markdown safety tests (pure string functions, no DOM).
// The chat renderer must never show broken intermediate markup while an
// answer streams token-by-token: unclosed code fences are closed
// synthetically, partial table separators are dropped, and dangling
// inline code spans are closed — without mutating complete markup.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

const { sanitizeStreaming } = await import("../src/lib/markdown-streaming.ts");

describe("sanitizeStreaming", () => {
  it("closes an unterminated fenced code block", () => {
    const out = sanitizeStreaming("Here:\n\n```ts\nconst x = 1;\ncon");
    assert.ok(out.endsWith("```"), out);
    assert.ok(out.includes("const x = 1;"));
  });

  it("leaves a closed fence untouched", () => {
    const src = "```ts\nconst x = 1;\n```\nDone.";
    assert.equal(sanitizeStreaming(src), src);
  });

  it("handles fences with language tags mid-stream", () => {
    const out = sanitizeStreaming("Text\n\n```python\ndef f(:");
    assert.ok(out.endsWith("```"), out);
  });

  it("drops a dangling partial table separator line", () => {
    const out = sanitizeStreaming("| A | B |\n|-");
    assert.ok(!out.endsWith("|-"), JSON.stringify(out));
    assert.ok(out.includes("| A | B |"), out);
  });

  it("does not mangle a complete table", () => {
    const src = "| A | B |\n|---|---|\n| 1 | 2 |";
    assert.equal(sanitizeStreaming(src), src);
  });

  it("closes a dangling inline code span on the last line", () => {
    const out = sanitizeStreaming("Use the `foo` and `bar");
    assert.ok(out.endsWith("`"), out);
  });

  it("leaves plain text and balanced inline code unchanged", () => {
    const src = "Hello **world**, use `code` here.";
    assert.equal(sanitizeStreaming(src), src);
  });

  it("leaves empty input empty", () => {
    assert.equal(sanitizeStreaming(""), "");
  });

  it("keeps a real separator row that is still being typed with content after it", () => {
    // Separator followed by a partial data row: separator must survive so
    // the table can render once the row completes.
    const src = "| A | B |\n|---|---|\n| 1 |";
    const out = sanitizeStreaming(src);
    assert.ok(out.includes("|---|---|"), out);
  });
});
