/**
 * User-memory extraction — turns explicit user statements into durable,
 * user-controlled project memory (stored as project instructions, the
 * existing Rules system: visible, editable, disable-able, deletable).
 *
 * What is learned (only from clear signals, never silently inferred):
 * - "Remember that …"        → remembered statement
 * - "I prefer/like/always …" → preference
 * - "Always …" / "Never …"   → standing rule
 * - "No, actually …" / "I meant …" / "That's wrong, …" → correction
 *
 * Safeguards (enforced here, server-side):
 * - Sensitive content is NEVER stored: API keys/secrets/passwords,
 *   card-like numbers, emails, phone-like numbers, tokens.
 * - Length-capped; the caller dedupes against existing memory.
 * - These are *user preferences/claims* scoped to this project — they
 *   never override verified platform facts (see founder.ts hierarchy)
 *   and storing one is always acknowledged in the reply.
 */

export interface MemoryCandidate {
  content: string;
  category: "memory" | "preference" | "requirement" | "correction";
}

const SENSITIVE = [
  /sk-[A-Za-z0-9_-]{8,}/, // API keys (OpenAI-style and friends)
  /\b(api[-_ ]?key|access[-_ ]?token|auth[-_ ]?token|bearer)\b/i,
  /\bpassword|passwd|secret|credential|private[-_ ]?key\b/i,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b\d{4}[- ]?\d{4}[- ]?\d{4}[- ]?\d{4}\b/, // card-like
  /\b\d{3}-\d{2}-\d{4}\b/, // SSN-like
  /[\w.+-]+@[\w-]+\.[\w.]+/, // email addresses are personal data
  /(\+\d{1,3}[-.\s]?)?\b\d{3}[-.\s]\d{3}[-.\s]\d{4}\b/, // phone-like
];

export function containsSensitiveMemory(text: string): boolean {
  return SENSITIVE.some((re) => re.test(text));
}

const MAX_MEMORY_CHARS = 300;

function cleanStatement(raw: string): string {
  return raw
    .replace(/\s+/g, " ")
    .replace(/[.]+$/, "")
    .trim()
    .slice(0, MAX_MEMORY_CHARS)
    .trim();
}

/** "I prefer X" → "User prefers X" (instruction voice, matches Rules UI). */
function toInstructionVoice(statement: string): string {
  return statement
    .replace(/^I\s+prefer\b/i, "User prefers")
    .replace(/^I\s+like\b/i, "User likes")
    .replace(/^I\s+always\b/i, "User always")
    .replace(/^I\s+never\b/i, "User never")
    .replace(/^I\s+want\b/i, "User wants");
}

/**
 * Extract memory candidates from one user prompt. Returns [] for
 * ordinary questions/requests — extraction requires an explicit
 * remember/prefer/always/never/correction signal, and anything
 * sensitive is dropped before it can be stored.
 */
export function extractMemories(prompt: string): MemoryCandidate[] {
  const text = String(prompt || "").replace(/\s+/g, " ").trim();
  if (!text || text.length < 12) return [];
  const found: MemoryCandidate[] = [];
  const push = (content: string, category: MemoryCandidate["category"]) => {
    const cleaned = cleanStatement(content);
    if (cleaned.length < 8) return;
    if (containsSensitiveMemory(cleaned)) return;
    if (!found.some((f) => f.content.toLowerCase() === cleaned.toLowerCase())) {
      found.push({ content: cleaned, category });
    }
  };

  const remember = text.match(/\bremember(?:\s+that)?\s+(.+)$/i);
  if (remember) push(toInstructionVoice(remember[1]), "memory");

  const correction = text.match(/(?:^|\b)(?:no|nope|actually|wait)[,:]?\s+(.+)$/i)
    || text.match(/\bthat'?s (?:wrong|incorrect|not right)\b[,:]?\s*(.+)$/i)
    || text.match(/\bI meant\b\s+(.+)$/i);
  if (correction && !remember) push(correction[1], "correction");

  const preference = text.match(/\bI (prefer|like|always want|always|never|want)\b(.+)$/i);
  if (preference) push(toInstructionVoice(`I ${preference[1]}${preference[2]}`), "preference");

  if (/^\s*(please\s+)?(always|never)\b/i.test(text)) {
    push(text.replace(/^\s*please\s+/i, ""), "requirement");
  }

  return found;
}
