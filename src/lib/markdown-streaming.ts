/**
 * Streaming-safety helpers for chat Markdown. Pure string functions so they
 * can be unit-tested without a DOM.
 */
export /**
 * Tables need a separator row (|---|---|) to parse as GFM. Mid-stream a
 * partially-typed separator breaks the table; drop only the partial
 * separator line itself, keep the header row for the next chunk.
 */
function sanitizeStreaming(text: string): string {
  // Close an unterminated fenced code block so partial code still renders
  // highlighted (and the closing fence arriving later is just markdown).
  const fenceCount = (text.match(/```/g) || []).length;
  let safe = text;
  if (fenceCount % 2 === 1) safe = `${safe}\n\`\`\``;
  // Drop a dangling partial table separator line such as "|-" / "|---"
  // (without a trailing newline yet) so the header isn't mangled.
  safe = safe.replace(/\n\|[-:|\s]*$/, "\n").replace(/\n\|[-:|\s]*\n[^\n|]*$/, "\n");
  // Close an unterminated inline code span at the very end.
  const lastLine = safe.split("\n").pop() || "";
  if ((lastLine.match(/`/g) || []).length % 2 === 1 && !safe.endsWith("`")) safe = `${safe}\``;
  return safe;
}

