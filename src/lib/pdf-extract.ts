/**
 * Server-side PDF understanding pipeline (Node runtime only — the agent route).
 *
 * Replaces the old browser regex extractor, which scrambled operator order
 * and produced garbage on PDFs with custom font encodings. Pipeline:
 *
 *   1. pdfjs-dist extracts the text layer page-by-page with layout-aware
 *      line reconstruction (handles ToUnicode CMaps, TJ kerning, ordering).
 *   2. Pages without a usable text layer (scanned pages, diagrams) are
 *      rendered to JPEG via @napi-rs/canvas:
 *      - OCR (Tesseract.js) turns them into searchable text for every model.
 *      - The rendered image is ALSO attached for vision-capable models, so
 *        diagrams/tables/layout are understood directly, not just OCR'd.
 *   3. `selectPdfContext` then fits pages into a character budget with
 *      page-aware retrieval: prompt-referenced pages first, then the opening
 *      pages, then an even sample — always with an explicit omission note,
 *      never silent truncation.
 *
 * Security: pdfjs eval disabled, font-face loading disabled, decoded image
 * size capped; page/render/OCR counts capped; no file contents are logged
 * (progress events carry counts only). OCR/vision failures degrade to an
 * honest per-page note instead of fabricated text.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";

export type PdfPageSource = "text" | "ocr" | "image" | "mixed" | "none";

export interface PdfPage {
  page: number;
  text: string;
  source: PdfPageSource;
  /** Rendered page image (image-only or diagram pages), base64 JPEG. */
  image?: { mediaType: "image/jpeg" | "image/png"; data: string };
  /** Tesseract mean confidence 0-100 when text came from OCR. */
  ocrConfidence?: number;
}

export interface PdfExtraction {
  pageCount: number;
  pages: PdfPage[];
  /** Pages that had no usable text layer and were processed as images. */
  imagePageNumbers: number[];
  /** Pages whose text came from OCR. */
  ocrPageNumbers: number[];
  /** Pages that could not be read at all (beyond caps or failures). */
  unreadPageNumbers: number[];
}

export interface PdfExtractOptions {
  maxPages?: number;
  maxRenderedPages?: number;
  maxOcrPages?: number;
  /** Pages to prioritize for rendering/OCR when caps bind (from the prompt). */
  priorityPages?: ReadonlySet<number>;
  onProgress?: (phase: "opened" | "text" | "render" | "ocr", done: number, total: number) => void;
}

const TINY_TEXT_CHARS = 40;
const RENDER_MAX_DIMENSION = 2048;

interface TextItemLike {
  str?: unknown;
  hasEOL?: boolean;
  transform?: number[];
  width?: number;
  height?: number;
}

/** Reconstruct readable lines from pdfjs text items (y-grouped, x-sorted). */
function itemsToText(items: TextItemLike[]): string {
  // pdfjs emits whitespace-only items for column gaps (width = gap size).
  // Drop them as content and let the gap math below decide between a word
  // space and a table cell separator.
  const strings = items.filter((it) => typeof it.str === "string" && it.str.trim().length > 0);
  if (!strings.length) return "";
  interface Placed { str: string; x: number; y: number; w: number; h: number }
  const placed: Placed[] = strings.map((it) => ({
    str: it.str as string,
    x: it.transform?.[4] ?? 0,
    y: it.transform?.[5] ?? 0,
    w: it.width ?? 0,
    h: it.height || 10,
  }));
  // Group into lines by near-identical baseline y.
  const lines: Placed[][] = [];
  for (const item of placed) {
    const line = lines.find((l) => Math.abs(l[0].y - item.y) <= Math.max(2, item.h * 0.4));
    if (line) line.push(item); else lines.push([item]);
  }
  lines.sort((a, b) => b[0].y - a[0].y);
  const textLines = lines.map((line) => {
    line.sort((a, b) => a.x - b.x);
    let out = "";
    for (let i = 0; i < line.length; i++) {
      const cur = line[i];
      if (i > 0) {
        const prev = line[i - 1];
        const gap = cur.x - (prev.x + prev.w);
        if (!out.endsWith(" ") && !out.endsWith("|") && !cur.str.startsWith(" ")) {
          // Wide gaps are table column boundaries — preserve them as cell
          // separators so the model can reconstruct exact rows/columns
          // instead of receiving space-collapsed mush.
          if (gap > prev.h * 3) out += " | ";
          else if (gap > prev.h * 0.25) out += " ";
        }
      }
      out += cur.str;
    }
    return out.trim();
  }).filter(Boolean);
  return textLines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

const normalize = (s: string) => s.replace(/\s+/g, " ").trim();

// ---------- OCR (lazy singleton worker; degrades to null when unavailable) ----------

type OcrWorker = { recognize: (img: Buffer) => Promise<{ data: { text: string; confidence?: number } }>; terminate: () => Promise<unknown> };
let ocrWorkerPromise: Promise<OcrWorker | null> | null = null;

async function getOcrWorker(): Promise<OcrWorker | null> {
  if (!ocrWorkerPromise) {
    ocrWorkerPromise = (async () => {
      try {
        // Tesseract's worker loads its wasm core via require()+fs inside
        // worker threads — files bundlers don't trace from the worker
        // entry alone. Anchoring the packages in this route's module
        // graph (they are serverExternalPackages, so whole package dirs
        // ship) guarantees the .wasm cores exist at runtime.
        // @ts-expect-error -- untyped CJS wasm core; graph anchor only, never called
        try { await import("tesseract.js-core"); } catch { /* graph anchor only */ }
        try { await import("wasm-feature-detect"); } catch { /* graph anchor only */ }
        // Same for the worker-thread entry tree: spawnWorker loads
        // worker-script/node/index.js by path at runtime, and its relative
        // requires (getCore/gunzip/cache/parent index) must ship with it.
        // Importing it here throws harmlessly off a worker thread
        // (parentPort is null) and is caught — the graph trace is the point.
        // @ts-expect-error -- untyped CJS worker entry; graph anchor only, never executed here
        try { await import("tesseract.js/src/worker-script/node/index.js"); } catch { /* graph anchor only */ }
        const { createWorker } = await import("tesseract.js");
        const localLang = join(process.cwd(), "node_modules/@tesseract.js-data/eng/4.0.0_best_int");
        const options = existsSync(join(localLang, "eng.traineddata.gz"))
          ? { langPath: localLang, cacheMethod: "readOnly" as const, logger: () => {} }
          : { logger: () => {} }; // production fallback: jsdelivr CDN default
        const worker = await createWorker("eng", 1, options);
        return worker as unknown as OcrWorker;
      } catch {
        return null;
      }
    })();
  }
  return ocrWorkerPromise;
}

/** Terminate the shared OCR worker (tests / graceful shutdown). */
export async function shutdownOcrWorker(): Promise<void> {
  if (!ocrWorkerPromise) return;
  const worker = await ocrWorkerPromise;
  ocrWorkerPromise = null;
  try { await worker?.terminate(); } catch { /* already gone */ }
}

async function ocrImage(bytes: Buffer): Promise<{ text: string; confidence: number }> {
  const worker = await getOcrWorker();
  if (!worker) return { text: "", confidence: 0 };
  const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error("ocr-timeout")), 45_000));
  try {
    const { data } = await Promise.race([worker.recognize(bytes), timeout]);
    return { text: data?.text?.trim() || "", confidence: typeof data?.confidence === "number" ? data.confidence : 0 };
  } catch {
    return { text: "", confidence: 0 };
  }
}

const MIN_USABLE_OCR_CONFIDENCE = 50;

// ---------- main extraction ----------

export async function extractPdf(bytes: Uint8Array, options: PdfExtractOptions = {}): Promise<PdfExtraction> {
  const maxPages = options.maxPages ?? 100;
  const maxRendered = options.maxRenderedPages ?? 8;
  const maxOcr = options.maxOcrPages ?? 10;
  const priority = options.priorityPages ?? new Set<number>();

  const { DOMMatrix, createCanvas } = await import("@napi-rs/canvas");
  (globalThis as { DOMMatrix?: unknown }).DOMMatrix ??= DOMMatrix;
   
  const pdfjs: any = await import("pdfjs-dist/legacy/build/pdf.mjs");

  const standardFonts = join(process.cwd(), "node_modules/pdfjs-dist/standard_fonts/");
  // pdfjs may detach/transfer the buffer, and a pooled Node Buffer view
  // (byteOffset != 0) would corrupt its reads — hand pdfjs a standalone
  // copy backed by its own exact-size ArrayBuffer.
  const data = new Uint8Array(bytes);
   
  const doc: any = await pdfjs.getDocument({
    data,
    disableFontFace: true,
    isEvalSupported: false,
    verbosity: 0,
    maxImageSize: 16_777_216,
    ...(existsSync(standardFonts) ? { standardFontDataUrl: standardFonts } : {}),
  }).promise;

  const pageCount: number = doc.numPages;
  const processCount = Math.min(pageCount, maxPages);
  options.onProgress?.("opened", processCount, pageCount);

  const pages: PdfPage[] = [];
  const imagePageCandidates: Array<{ index: number; pageNumber: number; wantsOcr: boolean }> = [];

  for (let n = 1; n <= processCount; n++) {
     
    const page: any = await doc.getPage(n);
    const tc = await page.getTextContent();
    const text = itemsToText((tc.items || []) as TextItemLike[]);
    const tiny = normalize(text).length < TINY_TEXT_CHARS;
    const textLen = normalize(text).length;
    // Pages the user explicitly asked about are always rendered so the
    // vision model sees their figures/tables/layout, not just the text
    // layer. Sparse pages with embedded images (figure + caption) too.
    const mustRender = priority.has(n);

    let hasImage = false;
    if (tiny || textLen < 1200 || mustRender) {
      try {
        const ops = await page.getOperatorList();
        const paint = pdfjs.OPS?.paintImageXObject;
        const paintInline = pdfjs.OPS?.paintInlineImageXObject;
        hasImage = (ops.fnArray || []).some((fn: number) => fn === paint || fn === paintInline);
      } catch { hasImage = false; }
    }

    const figurePage = hasImage && textLen < 800;
    if (!tiny && !figurePage && !mustRender) {
      pages[n - 1] = { page: n, text, source: "text" };
    } else {
      // Defer rendering/OCR until all text pages are done (progress order).
      pages[n - 1] = { page: n, text: tiny ? "" : text, source: tiny ? "none" : "mixed" };
      imagePageCandidates.push({ index: n - 1, pageNumber: n, wantsOcr: tiny });
    }
    if (n % 10 === 0 || n === processCount) options.onProgress?.("text", n, processCount);
  }

  // Render (+OCR) image-ish pages, prioritized pages first.
  const ordered = [...imagePageCandidates].sort((a, b) => {
    const pa = priority.has(a.pageNumber) ? 0 : 1;
    const pb = priority.has(b.pageNumber) ? 0 : 1;
    return pa - pb || a.pageNumber - b.pageNumber;
  });
  const imagePageNumbers = imagePageCandidates.map((c) => c.pageNumber).sort((a, b) => a - b);
  const ocrPageNumbers: number[] = [];
  const unreadPageNumbers: number[] = [];
  let rendered = 0;
  let ocrDone = 0;

  for (const cand of ordered) {
    const slot = pages[cand.index];
    if (rendered >= maxRendered && ocrDone >= maxOcr) {
      if (!cand.wantsOcr) slot.source = "text"; // text layer exists; just no render
      else if (slot.source === "none") unreadPageNumbers.push(cand.pageNumber);
      continue;
    }
     
    const page: any = await doc.getPage(cand.pageNumber);
    const baseViewport = page.getViewport({ scale: 1 });
    const scale = Math.min(3, RENDER_MAX_DIMENSION / Math.max(baseViewport.width, baseViewport.height));
    const viewport = page.getViewport({ scale });
    const canvas = createCanvas(Math.max(1, Math.floor(viewport.width)), Math.max(1, Math.floor(viewport.height)));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    rendered++;
    options.onProgress?.("render", rendered, imagePageCandidates.length);

    let mediaType: "image/jpeg" | "image/png" = "image/png";
    let encoded: Buffer;
    try {
      encoded = canvas.encodeSync("jpeg", 88);
      mediaType = "image/jpeg";
    } catch {
      encoded = canvas.toBuffer("image/png");
    }
    slot.image = { mediaType, data: encoded.toString("base64") };

    if (cand.wantsOcr) {
      if (ocrDone < maxOcr) {
        ocrDone++;
        options.onProgress?.("ocr", ocrDone, imagePageCandidates.filter((c) => c.wantsOcr).length);
        const ocr = await ocrImage(encoded);
        if (normalize(ocr.text).length >= TINY_TEXT_CHARS && ocr.confidence >= MIN_USABLE_OCR_CONFIDENCE) {
          slot.text = ocr.text;
          slot.source = "ocr";
          slot.ocrConfidence = ocr.confidence;
          ocrPageNumbers.push(cand.pageNumber);
        } else {
          slot.source = "image"; // vision models can still read it; text models cannot
        }
      } else {
        slot.source = "image";
      }
    }
    // "mixed" pages keep their text layer plus the rendered image.
  }

  for (const p of pages) {
    if (p.source === "none" && !unreadPageNumbers.includes(p.page)) unreadPageNumbers.push(p.page);
  }
  if (pageCount > maxPages) {
    for (let n = maxPages + 1; n <= pageCount; n++) unreadPageNumbers.push(n);
  }

  try { await doc.destroy(); } catch { /* already released */ }

  return {
    pageCount,
    pages,
    imagePageNumbers,
    ocrPageNumbers: ocrPageNumbers.sort((a, b) => a - b),
    unreadPageNumbers: [...new Set(unreadPageNumbers)].sort((a, b) => a - b),
  };
}

// ---------- page-aware context selection ----------

export interface PdfContextSelection {
  included: PdfPage[];
  omitted: number[];
  /** Ready-to-inject, page-labeled text block. */
  text: string;
}

/**
 * Fit extracted pages into a character budget honestly: referenced pages
 * win, then the opening pages, then an even sample of the rest. The header
 * always states which pages are included and that others were omitted due
 * to length — the model must never imply it read pages it did not see.
 */
export function selectPdfContext(
  extraction: PdfExtraction,
  displayName: string,
  referenced: number[],
  budgetChars = 80_000,
): PdfContextSelection {
  const { pages, pageCount } = extraction;
  const referencedSet = new Set(referenced.filter((n) => n >= 1 && n <= pages.length));
  const headerFor = (included: PdfPage[]) => {
    const nums = included.map((p) => p.page);
    const omittedCount = pageCount - included.length;
    const base = `[PDF attachment: ${displayName} — ${pageCount} page${pageCount === 1 ? "" : "s"} total]`;
    if (!omittedCount) return `${base}\nFull extracted text follows, labeled by page.`;
    const ranges = compressRanges(nums);
    return `${base}\nBecause the document is long, the text below includes pages ${ranges} only (prioritizing pages you mentioned). ${omittedCount} page(s) omitted due to length — if the answer needs an omitted page, tell the user which page to ask about next instead of guessing its contents.`;
  };
  const renderPage = (p: PdfPage) => {
    const lowConf = p.source === "ocr" && p.ocrConfidence !== undefined && p.ocrConfidence < 70;
    const tag = p.source === "ocr"
      ? `[Page ${p.page} — scanned image, read via OCR${lowConf ? ", low confidence — verify any quoted numbers against the page image" : ""}]`
      : `[Page ${p.page}]`;
    return `${tag}\n${p.text || "(no extractable text — see attached page image if provided)"}`;
  };

  const totalChars = pages.reduce((sum, p) => sum + p.text.length + 24, 0);
  if (totalChars <= budgetChars) {
    return { included: pages, omitted: [], text: `${headerFor(pages)}\n\n${pages.map(renderPage).join("\n\n")}` };
  }

  // Priority: referenced pages (in document order), then first two pages,
  // then the remainder in document order until the budget is exhausted.
  const priorityOrder = [
    ...pages.filter((p) => referencedSet.has(p.page)),
    ...pages.filter((p) => !referencedSet.has(p.page) && p.page <= 2),
    ...pages.filter((p) => !referencedSet.has(p.page) && p.page > 2),
  ];
  const chosen = new Set<number>();
  let used = 0;
  for (const p of priorityOrder) {
    const cost = p.text.length + 24;
    if (used + cost > budgetChars && chosen.size >= 1) continue;
    chosen.add(p.page);
    used += cost;
    if (used >= budgetChars) break;
  }
  const included = pages.filter((p) => chosen.has(p.page));
  const omitted = pages.filter((p) => !chosen.has(p.page)).map((p) => p.page);
  return { included, omitted, text: `${headerFor(included)}\n\n${included.map(renderPage).join("\n\n")}` };
}

function compressRanges(nums: number[]): string {
  if (!nums.length) return "none";
  const sorted = [...nums].sort((a, b) => a - b);
  const parts: string[] = [];
  let start = sorted[0];
  let prev = sorted[0];
  for (let i = 1; i <= sorted.length; i++) {
    if (i === sorted.length || sorted[i] !== prev + 1) {
      parts.push(start === prev ? String(start) : `${start}–${prev}`);
      start = sorted[i];
    }
    prev = sorted[i];
  }
  return parts.join(", ");
}
