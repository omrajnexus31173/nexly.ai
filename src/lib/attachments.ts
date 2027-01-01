/**
 * Shared attachment helpers (client + server safe, no Node/browser APIs).
 *
 * Security posture: claimed MIME types from clients are never trusted.
 * Images are identified by magic bytes and PDFs by their `%PDF-` header;
 * anything else is rejected before processing.
 */

export const IMAGE_MEDIA_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;
export type SupportedImageMediaType = (typeof IMAGE_MEDIA_TYPES)[number];

/** Hard server-side caps on decoded bytes (post base64 decode). */
export const MAX_IMAGE_BYTES = 4_000_000;
export const MAX_PDF_BYTES = 3_000_000;

/** Identify an image by its magic bytes. Returns null for anything else. */
export function sniffImageMediaType(bytes: Uint8Array): SupportedImageMediaType | null {
  if (bytes.length >= 8
    && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
    && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 6) {
    const head = String.fromCharCode(...bytes.subarray(0, 6));
    if (head === "GIF87a" || head === "GIF89a") return "image/gif";
  }
  if (bytes.length >= 12) {
    const riff = String.fromCharCode(...bytes.subarray(0, 4));
    const webp = String.fromCharCode(...bytes.subarray(8, 12));
    if (riff === "RIFF" && webp === "WEBP") return "image/webp";
  }
  return null;
}

/** PDFs carry `%PDF-` near the start (spec allows leading junk ≤1024 bytes). */
export function looksLikePdf(bytes: Uint8Array): boolean {
  const limit = Math.min(bytes.length, 1024);
  for (let i = 0; i + 5 <= limit; i++) {
    if (bytes[i] === 0x25 && bytes[i + 1] === 0x50 && bytes[i + 2] === 0x44 && bytes[i + 3] === 0x46 && bytes[i + 4] === 0x2d) return true;
  }
  return false;
}

/**
 * Normalize client-supplied base64 (strip whitespace, accept base64url,
 * restore padding) and validate the alphabet. Returns null when invalid —
 * providers only ever receive strict standard base64 from here.
 */
export function normalizeBase64(raw: string): string | null {
  if (!raw || typeof raw !== "string") return null;
  let data = raw.replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
  while (data.length % 4 !== 0) data += "=";
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(data)) return null;
  return data;
}

/** Exact decoded byte length of a normalized base64 string. */
export function base64DecodedLength(b64: string): number {
  const padding = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  return Math.floor((b64.length * 3) / 4) - padding;
}

/**
 * Page numbers a user refers to in their prompt ("summarize page 3",
 * "pages 4-6", "the last page"). Used to prioritize PDF context selection
 * and image-page rendering when a document exceeds processing budgets.
 */
export function referencedPdfPages(prompt: string, pageCount: number): number[] {
  const found = new Set<number>();
  const add = (n: number) => { if (Number.isFinite(n) && n >= 1 && n <= pageCount) found.add(Math.floor(n)); };
  const rangeRe = /\bpages?\s+(\d+)\s*(?:-|–|—|to)\s*(\d+)/gi;
  let m: RegExpExecArray | null;
  while ((m = rangeRe.exec(prompt))) {
    const a = Number(m[1]); const b = Number(m[2]);
    for (let p = Math.min(a, b); p <= Math.max(a, b) && p <= a + 24; p++) add(p);
  }
  const singleRe = /\bpages?\s+(\d+)\b/gi;
  while ((m = singleRe.exec(prompt))) add(Number(m[1]));
  if (/\bfirst page\b/i.test(prompt)) add(1);
  if (pageCount > 1 && /\blast page\b/i.test(prompt)) add(pageCount);
  if (pageCount > 1 && /\bpage\s+one\b/i.test(prompt)) add(1);
  return [...found].sort((a, b) => a - b);
}
