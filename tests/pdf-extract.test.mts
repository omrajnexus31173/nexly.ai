// Real-fixture PDF extraction tests (pdfjs-dist + canvas + OCR, NO network,
// NO provider calls). Fixtures in tests/fixtures/ were generated with
// reportlab/PIL: a 3-page text PDF with a table, a 2-page scanned (image-only)
// PDF, and a mixed text+scanned PDF. These assert the extracted content is
// the document's actual text — page by page, in order.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, describe, it } from "node:test";

const pdfExtract = await import("../src/lib/pdf-extract.ts");
const attachments = await import("../src/lib/attachments.ts");

const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));

// The shared Tesseract worker keeps the event loop alive; release it so
// the test process can exit.
after(async () => { await pdfExtract.shutdownOcrWorker(); });

describe("extractPdf — text PDF", () => {
  it("extracts all 3 pages with correct page attribution and order", async () => {
    const out = await pdfExtract.extractPdf(fixture("report-text.pdf"));
    assert.equal(out.pageCount, 3);
    assert.equal(out.pages.length, 3);
    assert.deepEqual(out.pages.map((p) => p.page), [1, 2, 3]);
    assert.ok(out.pages[0].text.includes("Project Kuiper revenue grew 12 percent"), out.pages[0].text.slice(0, 200));
    assert.ok(out.pages[0].text.includes("Executive Summary"));
    assert.deepEqual(out.unreadPageNumbers, []);
  });

  it("reads table cell values from page 2", async () => {
    const out = await pdfExtract.extractPdf(fixture("report-text.pdf"));
    const p2 = out.pages[1].text;
    assert.ok(p2.includes("Regional Revenue Table"), p2.slice(0, 200));
    assert.ok(p2.includes("$2.44M"), p2);
    assert.ok(p2.includes("+22%"), p2);
    assert.ok(p2.includes("-5%"), p2);
  });

  it("reads page 3 appendix facts", async () => {
    const out = await pdfExtract.extractPdf(fixture("report-text.pdf"));
    assert.ok(out.pages[2].text.includes("March 4"), out.pages[2].text.slice(0, 200));
    assert.ok(out.pages[2].text.includes("conveyor"));
    assert.ok(out.pages.every((p) => p.source === "text"));
  });
});

describe("extractPdf — scanned (image-only) PDF via OCR + render", () => {
  it("OCRs both pages and renders page images", async () => {
    const out = await pdfExtract.extractPdf(fixture("scanned.pdf"));
    assert.equal(out.pageCount, 2);
    assert.deepEqual(out.ocrPageNumbers, [1, 2]);
    assert.ok(out.pages[0].text.includes("INV-2026-0141"), out.pages[0].text);
    assert.ok(out.pages[0].text.includes("$4,280.00"), out.pages[0].text);
    assert.ok(out.pages[1].text.includes("Meridian Freight"), out.pages[1].text);
    assert.ok(out.pages[1].text.includes("MF-55210"), out.pages[1].text);
    for (const p of out.pages) {
      assert.ok(p.image, `page ${p.page} should have a rendered image`);
      assert.equal(p.image.mediaType, "image/jpeg");
      assert.ok(p.image.data.startsWith("/9j/"), "jpeg magic in base64");
    }
    assert.deepEqual(out.unreadPageNumbers, []);
  });

  it("mixed PDF: text page stays text, scanned page is OCR'd", async () => {
    const out = await pdfExtract.extractPdf(fixture("mixed.pdf"));
    assert.equal(out.pageCount, 2);
    assert.equal(out.pages[0].source, "text");
    assert.ok(out.pages[0].text.includes("48 satellites"), out.pages[0].text);
    assert.equal(out.pages[1].source, "ocr");
    assert.ok(out.pages[1].text.includes("Meridian Freight"), out.pages[1].text);
    assert.deepEqual(out.ocrPageNumbers, [2]);
  });
});

describe("extractPdf — invalid input", () => {
  it("rejects non-PDF bytes", async () => {
    const junk = new TextEncoder().encode("this is definitely not a pdf document at all");
    await assert.rejects(() => pdfExtract.extractPdf(junk));
  });

  it("rejects truncated PDF bytes", async () => {
    const good = fixture("report-text.pdf");
    await assert.rejects(() => pdfExtract.extractPdf(good.slice(0, 120)));
  });
});

describe("selectPdfContext — page-aware budget selection", () => {
  const fakeExtraction = (pageTexts: string[]): pdfExtract.PdfExtraction => ({
    pageCount: pageTexts.length,
    pages: pageTexts.map((text, i) => ({ page: i + 1, text, source: "text" as const })),
    imagePageNumbers: [],
    ocrPageNumbers: [],
    unreadPageNumbers: [],
  });

  it("includes everything when it fits, with a full-text header", () => {
    const sel = pdfExtract.selectPdfContext(fakeExtraction(["alpha page", "beta page"]), "doc.pdf", []);
    assert.deepEqual(sel.omitted, []);
    assert.ok(sel.text.includes("Full extracted text"));
    assert.ok(sel.text.includes("[Page 1]\nalpha page"));
    assert.ok(sel.text.includes("[Page 2]\nbeta page"));
  });

  it("prioritizes referenced pages over later pages when over budget", () => {
    const pages = Array.from({ length: 10 }, (_, i) => `page-${i + 1} ` + "x".repeat(2_000));
    const sel = pdfExtract.selectPdfContext(fakeExtraction(pages), "big.pdf", [7], 7_000);
    const nums = sel.included.map((p) => p.page);
    assert.ok(nums.includes(7), `referenced page 7 must be included (got ${nums})`);
    assert.ok(nums.includes(1) && nums.includes(2), `opening pages included (got ${nums})`);
    assert.ok(!nums.includes(10), `page 10 should be omitted (got ${nums})`);
    assert.ok(sel.omitted.includes(10));
    assert.ok(sel.text.includes("omitted due to length"), sel.text.slice(0, 300));
    assert.ok(sel.text.includes("[Page 7]"));
    // Included sections stay in document order.
    const ordered = [...nums].sort((a, b) => a - b);
    assert.deepEqual(nums, ordered);
  });

  it("marks OCR pages in their section header", () => {
    const ex = fakeExtraction(["scanned words here"]);
    ex.pages[0].source = "ocr";
    const sel = pdfExtract.selectPdfContext(ex, "scan.pdf", []);
    assert.ok(sel.text.includes("[Page 1 — scanned image, read via OCR]"));
  });
});

describe("referencedPdfPages", () => {
  it("parses single pages, ranges, first/last", () => {
    assert.deepEqual(attachments.referencedPdfPages("summarize page 3", 9), [3]);
    assert.deepEqual(attachments.referencedPdfPages("explain pages 2-4 please", 9), [2, 3, 4]);
    assert.deepEqual(attachments.referencedPdfPages("what is on the last page?", 9), [9]);
    assert.deepEqual(attachments.referencedPdfPages("and the first page?", 9), [1]);
    assert.deepEqual(attachments.referencedPdfPages("summarize this document", 9), []);
    assert.deepEqual(attachments.referencedPdfPages("page 99 of 9", 9), []);
  });
});
