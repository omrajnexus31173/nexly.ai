// PDF attachment text extraction tests (synthetic PDFs, no network).
// readPdfText supports text-based PDFs (uncompressed + FlateDecode content
// streams) and must throw — never fabricate — for scanned/image-only PDFs.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { deflateSync } from "node:zlib";

const { unescapePdfString, extractPdfTextOps, readPdfText } = await import("../src/lib/pdf-text.ts");

function pdfWithStream(streamBody: Buffer | string, dictExtra = ""): ArrayBuffer {
  const head = `%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >>\nendobj\n4 0 obj\n<< /Length ${Buffer.isBuffer(streamBody) ? streamBody.length : Buffer.byteLength(streamBody)} ${dictExtra}>>\nstream\n`;
  const tail = `\nendstream\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF`;
  const buf = Buffer.concat([
    Buffer.from(head, "latin1"),
    Buffer.isBuffer(streamBody) ? streamBody : Buffer.from(streamBody, "latin1"),
    Buffer.from(tail, "latin1"),
  ]);
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
}

describe("unescapePdfString", () => {
  it("unescapes escaped parentheses and backslashes", () => {
    assert.equal(unescapePdfString("Hello \\(World\\) \\\\ done"), "Hello (World) \\ done");
  });

  it("converts \\n \\r \\t escapes", () => {
    assert.equal(unescapePdfString("a\\nb\\rc\\td"), "a\nb\rc\td");
  });

  it("decodes octal escapes", () => {
    assert.equal(unescapePdfString("\\101\\102"), "AB");
  });

  it("passes plain text through", () => {
    assert.equal(unescapePdfString("plain text 123"), "plain text 123");
  });
});

describe("extractPdfTextOps", () => {
  it("extracts Tj strings", () => {
    const out = extractPdfTextOps("BT /F1 24 Tf 100 700 Td (Invoice total due) Tj ET");
    assert.equal(out, "Invoice total due");
  });

  it("extracts TJ array strings joined", () => {
    const out = extractPdfTextOps("[(Hel) 20 (lo) -10 ( World)] TJ");
    assert.equal(out, "Hello World");
  });

  it("extracts hex strings", () => {
    const out = extractPdfTextOps("<48656C6C6F> Tj");
    assert.equal(out, "Hello");
  });

  it("returns empty for content without text operators", () => {
    assert.equal(extractPdfTextOps("1 0 0 1 0 0 cm /Im1 Do"), "");
  });
});

describe("readPdfText", () => {
  it("reads an uncompressed text PDF", async () => {
    const pdf = pdfWithStream("BT /F1 24 Tf 100 700 Td (Quarterly revenue grew 12 percent) Tj ET");
    const text = await readPdfText(pdf);
    assert.ok(text.includes("Quarterly revenue grew 12 percent"), text);
  });

  it("reads a FlateDecode-compressed text PDF", async () => {
    const content = "BT /F1 24 Tf 100 700 Td (Compressed appendix with real findings here) Tj ET";
    const pdf = pdfWithStream(deflateSync(Buffer.from(content, "latin1")), "/Filter /FlateDecode ");
    const text = await readPdfText(pdf);
    assert.ok(text.includes("Compressed appendix with real findings here"), text);
  });

  it("throws for an image-only PDF (no text operators)", async () => {
    const pdf = pdfWithStream(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]));
    await assert.rejects(() => readPdfText(pdf), /no-readable-text/);
  });

  it("throws for non-PDF bytes", async () => {
    const notPdf = new TextEncoder().encode("this is just some text, not a pdf at all").buffer;
    await assert.rejects(() => readPdfText(notPdf as ArrayBuffer), /no-readable-text/);
  });
});
