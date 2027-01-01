// Wikipedia lead-image tests (pure parser, NO network).
// parseWikipediaSearchJson surfaces the API-provided pageimage thumbnail
// as imageUrl so chat answers can embed a real, attributed image. Only
// upload.wikimedia.org URLs pass; anything else is dropped, never invented.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

const { parseWikipediaSearchJson } = await import("../src/lib/agent/search-providers.ts");

const THUMB = "https://upload.wikimedia.org/wikipedia/commons/thumb/2/2d/Eiffel_Tower.jpg/640px-Eiffel_Tower.jpg";

function payload(pages: unknown[]) {
  return { query: { pages } };
}

describe("parseWikipediaSearchJson imageUrl", () => {
  it("surfaces the pageimage thumbnail as imageUrl", () => {
    const results = parseWikipediaSearchJson(payload([
      {
        title: "Eiffel Tower",
        fullurl: "https://en.wikipedia.org/wiki/Eiffel_Tower",
        extract: "The Eiffel Tower is a wrought-iron lattice tower in Paris.",
        thumbnail: { source: THUMB, width: 640, height: 427 },
        index: 1,
      },
    ]));
    assert.equal(results.length, 1);
    assert.equal(results[0].imageUrl, THUMB);
    assert.equal(results[0].provider, "wikipedia");
  });

  it("omits imageUrl when the page has no thumbnail", () => {
    const results = parseWikipediaSearchJson(payload([
      {
        title: "Obscure Topic",
        fullurl: "https://en.wikipedia.org/wiki/Obscure_Topic",
        extract: "A topic without a lead image.",
        index: 1,
      },
    ]));
    assert.equal(results.length, 1);
    assert.equal(results[0].imageUrl, undefined);
  });

  it("rejects non-Wikimedia thumbnail URLs instead of trusting them", () => {
    const results = parseWikipediaSearchJson(payload([
      {
        title: "Injected",
        fullurl: "https://en.wikipedia.org/wiki/Injected",
        extract: "Snippet.",
        thumbnail: { source: "https://evil.example/tracker.png" },
        index: 1,
      },
      {
        title: "Script Thumb",
        fullurl: "https://en.wikipedia.org/wiki/Script_Thumb",
        extract: "Snippet two.",
        thumbnail: { source: "javascript:alert(1)" },
        index: 2,
      },
    ]));
    assert.equal(results.length, 2);
    assert.equal(results[0].imageUrl, undefined);
    assert.equal(results[1].imageUrl, undefined);
  });

  it("handles missing/malformed payloads without throwing", () => {
    assert.deepEqual(parseWikipediaSearchJson(null), []);
    assert.deepEqual(parseWikipediaSearchJson({}), []);
    assert.deepEqual(parseWikipediaSearchJson(payload([{ title: "No URL", extract: "x" }])), []);
  });
});
