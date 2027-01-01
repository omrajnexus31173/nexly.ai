/**
 * Best-effort text extraction for user-attached PDFs. Text-based PDFs only
 * (uncompressed and FlateDecode content streams); scanned/image-only PDFs
 * throw so callers can say so honestly instead of pretending to have read
 * them. Also exported for unit tests.
 */
export function unescapePdfString(inner: string): string {
  let out = "";
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch !== "\\") { out += ch; continue; }
    const next = inner[++i];
    if (next === undefined) break;
    if (next === "n") out += "\n";
    else if (next === "r") out += "\r";
    else if (next === "t") out += "\t";
    else if (next === "b") out += "\b";
    else if (next === "f") out += "\f";
    else if (next >= "0" && next <= "7") {
      let oct = next;
      while (oct.length < 3 && inner[i + 1] >= "0" && inner[i + 1] <= "7") oct += inner[++i];
      out += String.fromCharCode(parseInt(oct, 8));
    } else out += next;
  }
  return out;
}

export function extractPdfTextOps(content: string): string {
  const pieces: string[] = [];
  const stringRe = /\(((?:[^()\\]|\\.)*)\)\s*(?:Tj|'|")/g;
  let m: RegExpExecArray | null;
  while ((m = stringRe.exec(content))) pieces.push(unescapePdfString(m[1]));
  const arrayRe = /\[((?:\((?:[^()\\]|\\.)*\)|[^\[\]])*)\]\s*TJ/g;
  while ((m = arrayRe.exec(content))) {
    const inner = m[1];
    const parts: string[] = [];
    const partRe = /\(((?:[^()\\]|\\.)*)\)/g;
    let p: RegExpExecArray | null;
    while ((p = partRe.exec(inner))) parts.push(unescapePdfString(p[1]));
    if (parts.length) pieces.push(parts.join(""));
  }
  const hexRe = /<([0-9A-Fa-f\s]+)>\s*Tj/g;
  while ((m = hexRe.exec(content))) {
    const hex = m[1].replace(/\s+/g, "");
    let s = "";
    for (let i = 0; i + 1 < hex.length; i += 2) s += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16));
    if (s.trim()) pieces.push(s);
  }
  return pieces.join("\n").replace(/\0/g, "").replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * Best-effort text extraction for text-based PDFs (uncompressed and
 * FlateDecode content streams). Throws for scanned/image-only PDFs so the
 * caller can say so honestly instead of pretending to have read it.
 */
export async function readPdfText(buffer: ArrayBuffer): Promise<string> {
  const bytes = new Uint8Array(buffer);
  const latin1 = new TextDecoder("latin1").decode(bytes);
  const texts: string[] = [];
  const streamRe = /(?:^|\n)stream\r?\n/g;
  let match: RegExpExecArray | null;
  const inflate = async (slice: Uint8Array): Promise<string> => {
    // Trailing EOL before "endstream" is not part of the zlib data.
    let len = slice.length;
    while (len > 0 && (slice[len - 1] === 10 || slice[len - 1] === 13)) len--;
    const stream = new Blob([slice.slice(0, len).buffer as ArrayBuffer]).stream().pipeThrough(new DecompressionStream("deflate"));
    const out = await new Response(stream).arrayBuffer();
    return new TextDecoder("latin1").decode(out);
  };
  while ((match = streamRe.exec(latin1))) {
    const start = match.index + match[0].length;
    const end = latin1.indexOf("endstream", start);
    if (end < 0) break;
    const slice = bytes.subarray(start, end);
    let content = new TextDecoder("latin1").decode(slice);
    if (!/\b(BT|Tj|TJ)\b/.test(content) && typeof DecompressionStream !== "undefined") {
      try { content = await inflate(slice); } catch { continue; }
    }
    const text = extractPdfTextOps(content);
    if (text) texts.push(text);
  }
  const joined = texts.join("\n").trim();
  if (joined.length < 20) throw new Error("no-readable-text");
  return joined.slice(0, 40_000);
}
