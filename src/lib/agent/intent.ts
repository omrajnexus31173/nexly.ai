// Conversational-intent classification for the agent engine.
//
// Ordinary conversation (greetings, thanks, casual questions) must be
// answered naturally — not routed through the project-inspection task
// framing and tool loop. This classifier recognizes conversational
// *intent categories* from general linguistic signals. It never maps
// individual phrases to canned answers; the reply itself is generated
// by the selected provider (with no tools offered), falling back to a
// short category-level local response only when no provider answers.
//
// Conservative by design: any project/development signal, or the
// absence of a positive conversational signal (e.g. bare follow-ups
// like "yes please"), means "not conversational" and the normal
// mode-based flow (with tools and project context) runs unchanged.

import { matchFounderQuery } from "@/lib/founder";

export type ConversationalCategory = "greeting" | "thanks" | "farewell" | "wellbeing" | "capability" | "casual";

export interface ConversationalIntent {
  category: ConversationalCategory;
}

// Project/development references: presence means the user is asking
// about the project or requesting work — never treat as casual chat.
const PROJECT_SIGNAL =
  /\b(project|this app|the app|my app|website|web ?app|webpage|page|file|files|codebase|component|bug|error|issue|feature|button|screen|database|login|header|menu|footer|sidebar|css|tsx|jsx|typescript|javascript|react|api|function|module|route|build|deploy|refactor|implement|create|add|fix|change|update|edit|modify|remove|delete|rename|generate|develop|design|redesign|restyle|revamp|tweak|broken|broke|inspect|list the|show me|read (?:the|my|this)|summarize this)\b/;

// Possessive/project-relative references also block casual treatment.
const PROJECT_RELATIVE_SIGNAL = /\b(my|this|the|our) (project|app|website|code|file|page|site)\b/;

const GREETING_START = /^(hi|hello|hey|hiya|yo|namaste|good morning|good afternoon|good evening|greetings)\b/;
const FAREWELL = /^(bye|goodbye|see you|see ya|later|gtg|cya)\b/;
const THANKS = /\b(thank you|thanks|thx|thank u)\b/;
// Whole-message praise only ("great!", "well done") — remarks with
// their own content ("nice weather today") are casual statements.
const PRAISE_ONLY = /^(great|awesome|perfect|nice work|well done|good job|lovely|wonderful|amazing|brilliant|nice)[!.]*$/;
// Bare affirmations/continuations refer to the previous task turn;
// they must keep the normal context-aware flow, never casual chat.
const FOLLOWUP_START = /^(yes|yeah|yep|sure|ok|okay|alright|fine|go ahead|continue|do it|please do|and|then|now)\b/;
const WELLBEING = /\bhow are you\b|\bhow('s| is) it going\b|\bhow do you feel\b|\bhow('s| is) your day\b/;
const CAPABILITY = /\bwho are you\b|\bwhat are you\b|\bwhat can you do\b|\bwhat do you do\b|\byour name\b|\bhelp me understand what you\b/;
// Requests to search the web / look things up (or about the latest
// news) need the tool-enabled flow with web_search — never the
// tool-less conversational branch.
const SEARCH_SIGNAL =
  /\b(search|look ?up|lookup|google|search the web|search online|on the web|on the internet|latest news|current news|news about|find out about)\b/;

const QUESTION_FORM = /\?\s*$|^(what|why|how|when|where|who|which|can|could|do|does|is|are|will|would|tell me|give me|explain|describe)\b/;

// Named-entity questions ("Who is OMRAJSINH RAVALJI?", "What is
// the Eiffel Tower?", "Tell me about Ada Lovelace") ask for facts
// about a specific entity. Memory-only answers hallucinate (seen
// in production: an invented politician/MLA biography), so these
// must take the tool flow where web_search can verify. Detected
// from capitalized name tokens in the ORIGINAL prompt (the
// classifier otherwise operates on lowered text). Capability
// small-talk ("Who are you?", "What can you do?") has no name
// tokens and stays conversational.
function hasNamedEntityQuestion(prompt: string): boolean {
  const words = prompt.trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) return false;
  const hasProperToken = words.slice(1).some((word) => {
    const cleaned = word.replace(/[?.!,;:]+$/, "");
    return /^[\p{Lu}][\p{L}'’-]+$/u.test(cleaned);
  });
  if (!hasProperToken) return false;
  return /^\s*(hi|hello|hey)?[,\s]*(who|what)\b/i.test(prompt)
    || /^\s*(hi|hello|hey)?[,\s]*(tell me about|describe|explain)\b/i.test(prompt);
}

export function isWebSearchRequest(prompt: string): boolean {
  const text = prompt.trim().toLowerCase().replace(/\s+/g, " ");
  // Explicit search/URL requests always take the tool flow — even
  // about the founder ("search about Omrajsinh Ravalji").
  if (SEARCH_SIGNAL.test(text) || /https?:\/\//i.test(prompt)) return true;
  // Founder identity questions are answered from verified platform
  // facts (see @/lib/founder) — never routed to web search, where
  // they would be guessed at. This outranks the named-entity rule.
  if (matchFounderQuery(prompt)) return false;
  // A URL in the prompt asks to read/fetch external content — that
  // is tool work (web_scrape/web_search), never small talk.
  return SEARCH_SIGNAL.test(text) || hasNamedEntityQuestion(prompt) || /^who\s+(is|was|were)\b/.test(text) || /https?:\/\//i.test(prompt);
}

export function classifyConversationalIntent(prompt: string): ConversationalIntent | null {
  const text = prompt.trim().toLowerCase().replace(/\s+/g, " ");
  if (!text) return null;
  const words = text.split(" ").filter(Boolean);
  // Long, detailed prompts are work requests, not small talk — even
  // when they open with a greeting ("Hi, please build a full app...").
  if (words.length > 20 || text.length > 200) return null;
  // Founder identity questions take the verified-facts path in the
  // engine (local responder or provider system prompt) — never the
  // generic casual-conversation fallback below.
  if (matchFounderQuery(prompt)) return null;
  if (PROJECT_SIGNAL.test(text) || PROJECT_RELATIVE_SIGNAL.test(text)) return null;
  if (SEARCH_SIGNAL.test(text)) return null;
  if (hasNamedEntityQuestion(prompt)) return null;
  if (/https?:\/\//i.test(prompt)) return null; // "read this URL" → tool flow (web_scrape)

  const short = words.length <= 8;
  if (FAREWELL.test(text) && short) return { category: "farewell" };
  if (THANKS.test(text) && words.length <= 10) return { category: "thanks" };
  if (GREETING_START.test(text)) return { category: "greeting" };
  if (WELLBEING.test(text)) return { category: "wellbeing" };
  if (CAPABILITY.test(text)) return { category: "capability" };
  // Remaining "who is/was ..." questions are about a person or role
  // (capability small-talk such as "who are you" handled above) —
  // verify via search instead of answering from memory.
  if (/^who\s+(is|was|were)\b/.test(text)) return null;
  if (PRAISE_ONLY.test(text) && short) return { category: "thanks" };
  if (FOLLOWUP_START.test(text)) return null;
  if (QUESTION_FORM.test(text)) return { category: "casual" };
  // Casual statements/remarks with no project signal ("today there
  // is a special day", "i'm feeling bored today") are conversation,
  // not work requests — answer them directly like other small talk.
  if (words.length >= 3 && words.length <= 12) return { category: "casual" };
  return null;
}

// Category-level fallback used ONLY when no provider answered. Kept
// generic per category (not per-phrase) and deliberately free of any
// project-inspection content.
export function conversationalLocalResponse(category: ConversationalCategory): string {
  switch (category) {
    case "greeting":
      return "Hello! Great to see you — how can I help today?";
    case "thanks":
      return "You're welcome! Happy to help — let me know what you'd like to do next.";
    case "farewell":
      return "Goodbye for now! Come back anytime you'd like to chat or build something.";
    case "wellbeing":
      return "I'm doing well, thanks for asking! How can I help you today?";
    case "capability":
      return "I'm NEXLY, an AI assistant — I can chat and answer questions, and I can also help build and edit web apps right here in this workspace. What would you like to do?";
    case "casual":
      return "Good question! Happy to answer it here — what else is on your mind?";
  }
}
