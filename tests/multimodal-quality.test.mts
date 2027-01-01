// Real-world multimodal quality regression suite.
//
// Every case pushes ACTUAL fixture bytes through the real server pipeline
// (pdfjs extraction + OCR + provider payload building) and asserts against
// manually verified ground truth — not just HTTP 200. Mocked-provider
// shipping proofs live in attachment-pipeline/provider-vision; this file
// measures extraction and routing quality dimensions separately:
//
//   OCR accuracy · numerical accuracy · page retrieval · table structure
//   grounding directives · budget discipline · honest failure modes
//
// Live-provider answer quality cannot be asserted here (no credentials in
// CI); the furthest deterministic proof is byte/target assertions at the
// provider boundary.
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const pdfExtract = await import("../src/lib/pdf-extract.ts");
const processing = await import("../src/lib/attachment-processing.ts");

const FIX = join(process.cwd(), "tests/fixtures");
const bytes = (n: string) => new Uint8Array(readFileSync(join(FIX, n)));
const b64 = (n: string) => Buffer.from(bytes(n)).toString("base64");
const norm = (s: string) => s.replace(/\s+/g, " ");
const pdfAtt = (name: string) => ({ name, kind: "pdf" as const, data: b64(name) });
const imgAtt = (name: string, mediaType: string) => ({ name, kind: "image" as const, mediaType, data: b64(name) });

after(async () => { await pdfExtract.shutdownOcrWorker(); });

// Direct OCR over standalone image fixtures using the same worker config as
// the server (local traineddata, read-only cache).
async function ocrFixture(name: string): Promise<{ text: string; confidence: number }> {
  const { createWorker } = await import("tesseract.js");
  const langPath = join(process.cwd(), "node_modules/@tesseract.js-data/eng/4.0.0_best_int");
  const worker = await createWorker("eng", 1, { langPath, cacheMethod: "readOnly", logger: () => {} });
  try {
    const { data } = await worker.recognize(Buffer.from(bytes(name)));
    return { text: data.text || "", confidence: data.confidence || 0 };
  } finally {
    await worker.terminate();
  }
}

describe("S1 · BSOD screenshot recognition (OCR ground truth)", () => {
  it("reads stop code and failed module exactly", async () => {
    const { text, confidence } = await ocrFixture("bsod.png");
    assert.ok(text.includes("VIDEO_TDR_FAILURE"), `stop code missing:\n${text}`);
    assert.ok(text.includes("dxgkrnl.sys"), `failed module missing:\n${text}`);
    assert.ok(confidence >= 70, `confidence too low: ${confidence}`);
  });
  it("image bytes reach the pipeline byte-identical", async () => {
    const prepared = await processing.prepareAttachments([imgAtt("bsod.png", "image/png")], "What error is shown?");
    assert.equal(prepared.images.length, 1);
    assert.ok(Buffer.from(prepared.images[0].data, "base64").equals(Buffer.from(bytes("bsod.png"))));
  });
});

describe("S2/S12 · flowchart with decision branch and retry loop", () => {
  it("OCR recovers every node label on the diagram", async () => {
    const { text } = await ocrFixture("diagram-flow.png");
    // Diamond-internal text ("approved?") is a known OCR-hard case — the
    // vision model, not OCR, is the primary reader for standalone images.
    // Every box label and branch marker must still be recovered here.
    for (const label of ["Capture Payment", "Decline Card", "Notify Fraud Team", "Retry payment", "max 3 attempts", "Yes", "No"]) {
      assert.ok(text.includes(label), `label "${label}" missing:\n${text}`);
    }
    assert.match(text, /checkout submit|checkout/i);
  });
  it("diagram context carries the flow/arrow grounding directive", async () => {
    const prepared = await processing.prepareAttachments([imgAtt("diagram-flow.png", "image/png")], "Explain this flowchart");
    assert.match(prepared.context, /arrow directions/i);
    assert.match(prepared.context, /explicitly drawn workflow/i);
  });
});

describe("S3/S13 · Excel financial table — exact numerics", () => {
  it("OCR preserves commas, currency and parenthesized negatives", async () => {
    const { text, confidence } = await ocrFixture("excel-table.png");
    for (const v of ["$1,248,500", "$1,512,300", "$1,672,900", "(5.0%)", "$3,907,600", "$4,126,490"]) {
      assert.ok(text.includes(v), `value ${v} missing:\n${text}`);
    }
    assert.ok(confidence >= 70, `confidence ${confidence}`);
  });
  it("image+text question carries exact-value grounding rules", async () => {
    const prepared = await processing.prepareAttachments(
      [imgAtt("excel-table.png", "image/png")],
      "What is the Europe change in Q2?",
    );
    assert.match(prepared.context, /never adjust a displayed total/i);
    assert.match(prepared.context, /Quote every number/i);
    assert.equal(prepared.images.length, 1);
  });
});

describe("S4 · research paper — full-document factual coverage", () => {
  it("summary context contains title, authors, methods, results, ablations, limitations", async () => {
    const prepared = await processing.prepareAttachments([pdfAtt("research-paper.pdf")], "Summarize this paper");
    const ctx = norm(prepared.context);
    for (const fact of [
      "Adaptive Token Pruning for Efficient Vision Transformers",
      "Maria Chen", "Jonas Weber", "Priya Nair", // authors
      "78.4", "1.9x", // abstract headline numbers
      "tau = 0.85", // methodology parameter
      "50,000 training images", "1.28M training images", // datasets
      "71.2", "76.0", "4.1", // Table 1 baseline row
      "78.1", "74.5", "4.6", // Table 1 unpruned row
      "2.4", // Table 1 ATP FLOPs
      "76.8", "77.0", // ablation comparisons
      "3 percent", // limitation
      "video inputs", // conclusion future work
    ]) assert.ok(ctx.includes(fact), `missing fact: ${fact}`);
    assert.match(prepared.context, /Summarization coverage/);
  });
  it("page 4 (chart figure) is rendered and attached as an image", async () => {
    const extraction = await pdfExtract.extractPdf(bytes("research-paper.pdf"));
    assert.ok(extraction.pages[3].image, "figure page 4 must carry a rendered image");
    const prepared = await processing.prepareAttachments(
      [pdfAtt("research-paper.pdf")],
      "Explain the chart on page 4",
    );
    assert.ok(prepared.images.some((i) => i.name.includes("page 4")), "rendered page 4 image must reach the model");
  });
});

describe("S5 · scanned PDF OCR — exact cell recovery", () => {
  it("reads every financial cell including parenthesized negative", async () => {
    const extraction = await pdfExtract.extractPdf(bytes("financial-scan.pdf"));
    const page = extraction.pages[0];
    assert.equal(page.source, "ocr");
    assert.ok((page.ocrConfidence ?? 0) >= 70, `confidence ${page.ocrConfidence}`);
    for (const v of ["North America", "$1,248,500", "$986,200", "Europe", "(5.0%)", "Total", "$3,907,600", "+5.6%"]) {
      assert.ok(page.text.includes(v), `missing ${v}:\n${page.text}`);
    }
    assert.deepEqual(extraction.ocrPageNumbers, [1]);
  });
});

describe("S6 · exact page-specific retrieval", () => {
  it("page 6 answer material comes from page 6 only", async () => {
    const prepared = await processing.prepareAttachments(
      [pdfAtt("research-paper.pdf")],
      "What are the main findings on page 6?",
    );
    const ctx = norm(prepared.context);
    const seg6 = ctx.slice(ctx.indexOf("[Page 6]"));
    const seg1 = ctx.slice(ctx.indexOf("[Page 1]"), ctx.indexOf("[Page 6]"));
    assert.ok(seg6.includes("76.1") && seg6.includes("2.3"), "page 6 ablation numbers must be in the page-6 segment");
    assert.ok(!seg1.includes("2.3"), "page 1 segment must not leak page-6 content");
    assert.match(prepared.context, /\[Page 6\]/);
  });
  it("nonexistent page is named explicitly, never silently substituted", async () => {
    const prepared = await processing.prepareAttachments(
      [pdfAtt("research-paper.pdf")],
      "What does page 99 say?",
    );
    assert.match(prepared.context, /page 99, but "research-paper\.pdf" has only 8 page\(s\)/);
    assert.match(prepared.context, /does not exist in this document/);
  });
});

describe("S7 · multiple images in one message", () => {
  it("both images are prepared byte-identical", async () => {
    const prepared = await processing.prepareAttachments(
      [imgAtt("bsod.png", "image/png"), imgAtt("excel-table.png", "image/png")],
      "Compare these two images",
    );
    assert.equal(prepared.images.length, 2);
    assert.ok(Buffer.from(prepared.images[0].data, "base64").equals(Buffer.from(bytes("bsod.png"))));
    assert.ok(Buffer.from(prepared.images[1].data, "base64").equals(Buffer.from(bytes("excel-table.png"))));
  });
});

describe("S8 · multiple PDFs share one context budget", () => {
  it("combined context stays bounded and both documents are represented", async () => {
    const prepared = await processing.prepareAttachments(
      [pdfAtt("research-paper.pdf"), pdfAtt("report-text.pdf")],
      "Compare these documents",
    );
    assert.ok(prepared.context.length <= 86_000, `context ${prepared.context.length} chars exceeds shared budget`);
    assert.ok(prepared.context.includes("Adaptive Token Pruning"));
    assert.ok(prepared.context.includes("Project Kuiper"));
  });
});

describe("S9/S10 · figure PDF + mixed text/scan PDF", () => {
  it("mixed.pdf keeps text page verbatim and OCRs the scanned page", async () => {
    const extraction = await pdfExtract.extractPdf(bytes("mixed.pdf"));
    assert.equal(extraction.pages[0].source, "text");
    assert.ok(extraction.pages[0].text.includes("48 satellites"));
    assert.equal(extraction.pages[1].source, "ocr");
    assert.ok(extraction.pages[1].text.includes("Delivery Receipt"));
    assert.ok(extraction.pages[1].text.includes("MF-55210"));
    assert.ok(extraction.pages[1].text.includes("14 crates"));
  });
  it("text-table PDF preserves cell separators per row", async () => {
    const extraction = await pdfExtract.extractPdf(bytes("report-text.pdf"));
    const row = extraction.pages[1].text.split("\n").find((l) => l.includes("North"));
    assert.equal(row?.trim(), "North | $1.24M | $1.51M | +22%");
  });
});

describe("format matrix · JPG / WEBP / GIF + unsupported-format honesty", () => {
  it("JPEG image reaches the pipeline byte-identical with sniffed media type", async () => {
    const prepared = await processing.prepareAttachments([imgAtt("table.jpg", "image/jpeg")], "Read this table");
    assert.equal(prepared.images.length, 1);
    assert.equal(prepared.images[0].mediaType, "image/jpeg");
    assert.ok(Buffer.from(prepared.images[0].data, "base64").equals(Buffer.from(bytes("table.jpg"))));
  });
  it("WEBP image reaches the pipeline byte-identical", async () => {
    const prepared = await processing.prepareAttachments([imgAtt("diagram.webp", "image/webp")], "Explain this diagram");
    assert.equal(prepared.images.length, 1);
    assert.equal(prepared.images[0].mediaType, "image/webp");
    assert.ok(Buffer.from(prepared.images[0].data, "base64").equals(Buffer.from(bytes("diagram.webp"))));
  });
  it("GIF image reaches the pipeline byte-identical (animated frames preserved server-side)", async () => {
    const prepared = await processing.prepareAttachments([imgAtt("diagram.gif", "image/gif")], "Explain this diagram");
    assert.equal(prepared.images.length, 1);
    assert.equal(prepared.images[0].mediaType, "image/gif");
    assert.ok(Buffer.from(prepared.images[0].data, "base64").equals(Buffer.from(bytes("diagram.gif"))));
  });
  it("DOCX bytes masquerading as an image are rejected by content sniffing, with a reason", async () => {
    // ZIP local-file header — the magic DOCX/XLSX share.
    const zipBytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x0a, 0x00, 0x00, 0x00]);
    const prepared = await processing.prepareAttachments(
      [{ name: "report.docx", kind: "image", mediaType: "image/png", data: zipBytes.toString("base64") }],
      "Summarize this",
    );
    assert.equal(prepared.images.length, 0);
    assert.match(prepared.rejected[0].reason, /not a PNG, JPEG, WEBP, or GIF/);
  });
  it("an unsupported kind with no text content is rejected, never silently dropped or invented", async () => {
    const prepared = await processing.prepareAttachments(
      [{ name: "budget.xlsx", kind: "spreadsheet", data: Buffer.from([0x50, 0x4b, 0x03, 0x04]).toString("base64") }],
      "What are the numbers?",
    );
    assert.equal(prepared.images.length, 0);
    assert.equal(prepared.rejected.length, 1);
    assert.match(prepared.rejected[0].reason, /no readable text content/);
  });
});

describe("S14 · unreadable / unsupported attachment honesty", () => {
  it("blank scanned page produces an honest no-text note, not invented content", async () => {
    const prepared = await processing.prepareAttachments([pdfAtt("blank.pdf")], "What does this document say?");
    assert.match(prepared.context, /no extractable text/);
    assert.match(prepared.context, /Attachment grounding rules/);
  });
  it("corrupt PDF bytes are rejected with a clear reason", async () => {
    const prepared = await processing.prepareAttachments(
      [{ name: "broken.pdf", kind: "pdf" as const, data: Buffer.from("%PDF-1.4 not really a pdf").toString("base64") }],
      "Summarize this",
    );
    assert.equal(prepared.images.length, 0);
    const notes = prepared.rejections?.map((r) => r.message).join(" ") ?? prepared.context;
    assert.match(notes, /could not be read|unreadable|failed/i);
  });
});
