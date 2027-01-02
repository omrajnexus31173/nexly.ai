/**
 * Automatic project naming for conversation-first projects.
 *
 * A project created from "New Project" starts with the shared placeholder
 * title below — the user is never asked for a name up front. As soon as
 * the first user message arrives, the agent route replaces the placeholder
 * with a title derived from that message (mirroring how conversation
 * titles are already derived there) and fills an empty description with
 * the same prompt. Projects with real names (form-created, templates,
 * user-renamed) are never touched: derivation only applies while the
 * placeholder is in place.
 */

export const UNTITLED_PROJECT_NAME = "Untitled project";

/** True while a conversation-born project still carries the placeholder. */
export function isUntitledProjectName(name: string | null | undefined): boolean {
  return !name || name.trim() === UNTITLED_PROJECT_NAME;
}

const LEADING_VERB = /^(build|create|make|generate|design|develop|add)\s+(a|an|the|me)?\s+/i;

/**
 * Derive a short, sensible project title from free-form prompt text:
 * strips a leading imperative ("Build a …", "Create an …"), collapses
 * whitespace, and caps length. Falls back to the placeholder when the
 * prompt carries no usable words.
 */
export function deriveProjectTitle(text: string | null | undefined): string {
  const cleaned = String(text || "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(LEADING_VERB, "")
    .trim();
  if (!cleaned) return UNTITLED_PROJECT_NAME;
  const words = cleaned.split(" ").slice(0, 7).join(" ");
  const capped = words.length > 48 ? `${words.slice(0, 48).trimEnd()}…` : words;
  // Title-case the first letter for a tidy dashboard label; keep the rest verbatim.
  return capped.charAt(0).toUpperCase() + capped.slice(1);
}
