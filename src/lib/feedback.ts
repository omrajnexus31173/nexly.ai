/**
 * User feedback — the privacy contract lives here, server-side:
 *
 * - Categories are a fixed enum (bug, incorrect answer, image/document
 *   understanding, performance, feature request, general).
 * - The submitted record contains ONLY: category, the message text the
 *   user typed into the feedback form, and — only when the user gave
 *   explicit consent (strict boolean true) — a truncated excerpt they
 *   chose to include. Conversations, attachments, and API keys are
 *   never attached automatically, and an excerpt sent without consent
 *   is dropped before storage even if a client includes one.
 * - Length caps keep records small and abuse-resistant.
 */

export const FEEDBACK_CATEGORIES = [
  "bug",
  "incorrect_answer",
  "image_issue",
  "document_issue",
  "performance_issue",
  "feature_request",
  "general",
] as const;

export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number];

export const FEEDBACK_CATEGORY_LABELS: Record<FeedbackCategory, string> = {
  bug: "Bug report",
  incorrect_answer: "Incorrect AI answer",
  image_issue: "Image understanding problem",
  document_issue: "PDF / document problem",
  performance_issue: "Performance problem",
  feature_request: "Feature request",
  general: "General feedback",
};

export const FEEDBACK_MAX_MESSAGE_CHARS = 2_000;
export const FEEDBACK_MAX_EXCERPT_CHARS = 500;

export interface ParsedFeedback {
  category: FeedbackCategory;
  message: string;
  /** Present only with explicit consent; otherwise null (dropped). */
  excerpt: string | null;
  consentGiven: boolean;
}

export type FeedbackParseResult =
  | { ok: true; value: ParsedFeedback }
  | { ok: false; error: string };

export function parseFeedbackBody(body: unknown): FeedbackParseResult {
  if (!body || typeof body !== "object") return { ok: false, error: "Feedback body is required." };
  const record = body as Record<string, unknown>;

  const categoryRaw = String(record.category || "");
  if (!(FEEDBACK_CATEGORIES as readonly string[]).includes(categoryRaw)) {
    return { ok: false, error: `Category must be one of: ${FEEDBACK_CATEGORIES.join(", ")}.` };
  }
  const message = String(record.message || "").trim();
  if (!message) return { ok: false, error: "Please describe your feedback." };
  if (message.length > FEEDBACK_MAX_MESSAGE_CHARS) {
    return { ok: false, error: `Feedback is too long (max ${FEEDBACK_MAX_MESSAGE_CHARS} characters).` };
  }

  // Consent gate: only a literal `true` keeps an excerpt. Anything else
  // (missing, false, truthy strings) drops it — the server enforces this
  // regardless of what the client claims to have shown the user.
  const consentGiven = record.consent === true;
  let excerpt: string | null = null;
  if (consentGiven) {
    const raw = String(record.excerpt || "").trim();
    if (raw) excerpt = raw.slice(0, FEEDBACK_MAX_EXCERPT_CHARS);
  }

  return { ok: true, value: { category: categoryRaw as FeedbackCategory, message, excerpt, consentGiven } };
}
