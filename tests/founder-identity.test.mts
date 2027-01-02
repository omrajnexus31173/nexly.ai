import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  FOUNDER_NAME, FOUNDER_ROLE, matchFounderQuery, founderAnswer,
  getFounderProfile, founderProfileConfigured, founderIdentityPrompt,
} from "../src/lib/founder.ts";
import { extractMemories, containsSensitiveMemory } from "../src/lib/memory.ts";
import { classifyConversationalIntent, isWebSearchRequest } from "../src/lib/agent/intent.ts";

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

// ---------- Founder intent: wording + spelling variants ----------

test("founder questions are understood across wordings (user's canonical set)", () => {
  const cases: Array<[string, string]> = [
    ["Who is Omrajsinh Ravalji?", "who-is"],
    ["Who created NEXLY AI?", "creator"],
    ["Who owns NEXLY?", "owner"],
    ["Tell me about the founder.", "about"],
    ["Who is Omrajsih Ravalji?", "who-is"], // misspelling
    ["Who made this AI?", "creator"],
  ];
  for (const [q, kind] of cases) {
    const m = matchFounderQuery(q);
    assert.ok(m, `should match: ${q}`);
    assert.equal(m.kind, kind, `${q} -> ${kind}`);
  }
});

test("fuzzy name matching tolerates typos, case, and partial names", () => {
  for (const q of [
    "who is omrajsinh ravalji",
    "Who is Omraj Ravalji?",
    "WHO IS OMRAJSINH RAVALJI",
    "Who is Omrajsinh Ravaljii?",
    "Tell me about Omrajsih Ravalji",
    "Who is the founder of NEXLY AI?",
    "Who founded NEXLY?",
    "Who is behind NEXLY AI?",
    "Who started this platform?",
  ]) {
    assert.ok(matchFounderQuery(q), `should match: ${q}`);
  }
});

test("unrelated companies/people are NOT confused with NEXLY's founder", () => {
  for (const q of [
    "Who founded Microsoft?",
    "Who is Sundar Pichai?",
    "Who created OpenAI?",
    "Tell me about the founder of Google",
    "Who owns this file?",
  ]) {
    assert.equal(matchFounderQuery(q), null, `should NOT match: ${q}`);
  }
});

test("build/edit requests mentioning the founder are NOT identity questions", () => {
  for (const q of [
    "Build a portfolio for Omrajsinh Ravalji",
    "Create a landing page for a tech founder",
    "Update the founder photo on the homepage",
    "Add a founder section to my site",
  ]) {
    assert.equal(matchFounderQuery(q), null, `should NOT match: ${q}`);
  }
});

test("short follow-ups in a founder conversation resolve (same-conversation learning)", () => {
  const prev = ["Who is Omrajsinh Ravalji?"];
  assert.equal(matchFounderQuery("And who owns it?", { previousUserPrompts: prev })?.kind, "owner");
  assert.equal(matchFounderQuery("What is his LinkedIn?", { previousUserPrompts: ["Tell me about the founder"] })?.kind, "contact");
  // Same follow-up WITHOUT founder context stays unmatched.
  assert.equal(matchFounderQuery("And who owns it?"), null);
  assert.equal(matchFounderQuery("And who owns it?", { previousUserPrompts: ["Build a todo app"] }), null);
});

// ---------- Intent routing integration ----------

test("intent routing: founder questions bypass web search and casual fallback", () => {
  assert.equal(isWebSearchRequest("Who is Omrajsih Ravalji?"), false);
  assert.equal(isWebSearchRequest("Who created NEXLY AI?"), false);
  assert.equal(classifyConversationalIntent("Tell me about the founder"), null);
  assert.equal(classifyConversationalIntent("Who is Omrajsinh Ravalji?"), null);
  // Non-founder named entities still route to search (unchanged behavior).
  assert.equal(isWebSearchRequest("Who is Sundar Pichai?"), true);
});

// ---------- Natural variation, constant facts ----------

test("founder answers vary naturally by phrasing/seed while facts stay constant", () => {
  const prompts = ["Who created NEXLY AI?", "Who is Omrajsinh Ravalji?", "Tell me about the founder"];
  const answers = new Set<string>();
  for (const q of prompts) {
    const m = matchFounderQuery(q)!;
    for (let seed = 0; seed < 4; seed++) answers.add(founderAnswer(m, q, seed));
  }
  assert.ok(answers.size >= 6, `expected varied phrasings, got ${answers.size}: ${[...answers].join(" | ")}`);
  for (const a of answers) {
    assert.ok(a.includes(FOUNDER_NAME), `fact present: ${a}`);
    assert.match(a, /founder|creator|created|founded|owner|owns/i, `role stated: ${a}`);
  }
});

test("founder answers never invent biography (no dates, places, schools, employers)", () => {
  const kinds = ["who-is", "creator", "owner", "about"] as const;
  const banned = /\b(19|20)\d\d\b|\bborn\b|\bhometown\b|\bgraduated\b|\bstudied\b|\buniversity\b|\bcollege\b|\bworked at\b|\bpreviously\b|\bknown for\b/i;
  for (const kind of kinds) {
    for (let seed = 0; seed < 5; seed++) {
      const a = founderAnswer({ kind, mentionsName: kind === "who-is" }, "question", seed);
      assert.doesNotMatch(a, banned, `invented bio in: ${a}`);
      assert.ok(a.length <= 260, `concise: ${a}`);
    }
  }
});

// ---------- Profile config: photo/LinkedIn only when configured ----------

test("founder profile assets come only from env and only when valid https", () => {
  const savedPhoto = process.env.NEXLY_FOUNDER_PHOTO_URL;
  const savedLinkedin = process.env.NEXLY_FOUNDER_LINKEDIN_URL;
  try {
    delete process.env.NEXLY_FOUNDER_PHOTO_URL;
    delete process.env.NEXLY_FOUNDER_LINKEDIN_URL;
    let p = getFounderProfile();
    assert.equal(p.name, FOUNDER_NAME);
    assert.equal(p.role, FOUNDER_ROLE);
    assert.equal(p.photoUrl, null);
    assert.equal(p.linkedinUrl, null);
    assert.equal(founderProfileConfigured(p), false);

    process.env.NEXLY_FOUNDER_PHOTO_URL = "https://cdn.example.com/founder.jpg";
    process.env.NEXLY_FOUNDER_LINKEDIN_URL = "https://www.linkedin.com/in/example";
    p = getFounderProfile();
    assert.equal(p.photoUrl, "https://cdn.example.com/founder.jpg");
    assert.equal(p.linkedinUrl, "https://www.linkedin.com/in/example");
    assert.equal(founderProfileConfigured(p), true);

    // Unsafe/invalid values are rejected, never passed through.
    process.env.NEXLY_FOUNDER_PHOTO_URL = "javascript:alert(1)";
    process.env.NEXLY_FOUNDER_LINKEDIN_URL = "http://linkedin.com/in/x";
    p = getFounderProfile();
    assert.equal(p.photoUrl, null);
    assert.equal(p.linkedinUrl, null);
    assert.equal(founderProfileConfigured(p), false);
  } finally {
    if (savedPhoto === undefined) delete process.env.NEXLY_FOUNDER_PHOTO_URL; else process.env.NEXLY_FOUNDER_PHOTO_URL = savedPhoto;
    if (savedLinkedin === undefined) delete process.env.NEXLY_FOUNDER_LINKEDIN_URL; else process.env.NEXLY_FOUNDER_LINKEDIN_URL = savedLinkedin;
  }
});

test("founder answers include LinkedIn only when configured", () => {
  const saved = process.env.NEXLY_FOUNDER_LINKEDIN_URL;
  try {
    delete process.env.NEXLY_FOUNDER_LINKEDIN_URL;
    const unconfigured = founderAnswer({ kind: "contact", mentionsName: false }, "LinkedIn?", 0);
    assert.doesNotMatch(unconfigured, /linkedin\.com/);
    process.env.NEXLY_FOUNDER_LINKEDIN_URL = "https://www.linkedin.com/in/omraj";
    const withLink = founderAnswer({ kind: "contact", mentionsName: false }, "LinkedIn?", 0);
    assert.ok(withLink.includes("https://www.linkedin.com/in/omraj"));
  } finally {
    if (saved === undefined) delete process.env.NEXLY_FOUNDER_LINKEDIN_URL; else process.env.NEXLY_FOUNDER_LINKEDIN_URL = saved;
  }
});

test("identity prompt states verified facts + product≠provider, LinkedIn only when configured", () => {
  const saved = process.env.NEXLY_FOUNDER_LINKEDIN_URL;
  try {
    delete process.env.NEXLY_FOUNDER_LINKEDIN_URL;
    const bare = founderIdentityPrompt();
    assert.ok(bare.includes(FOUNDER_NAME));
    assert.match(bare, /attribute NEXLY AI's creation to a model provider/);
    assert.doesNotMatch(bare, /linkedin\.com/);
    process.env.NEXLY_FOUNDER_LINKEDIN_URL = "https://www.linkedin.com/in/omraj";
    assert.ok(founderIdentityPrompt().includes("https://www.linkedin.com/in/omraj"));
  } finally {
    if (saved === undefined) delete process.env.NEXLY_FOUNDER_LINKEDIN_URL; else process.env.NEXLY_FOUNDER_LINKEDIN_URL = saved;
  }
});

// ---------- User memory extraction + safeguards ----------

test("memory: explicit remember/prefer/always/correction signals are extracted", () => {
  assert.deepEqual(extractMemories("Remember that I prefer dark blue buttons"), [
    { content: "User prefers dark blue buttons", category: "memory" },
  ]);
  assert.equal(extractMemories("I prefer compact layouts")[0]?.category, "preference");
  assert.equal(extractMemories("Always show the search bar")[0]?.category, "requirement");
  assert.equal(extractMemories("Never use popups on load")[0]?.category, "requirement");
  assert.equal(extractMemories("No, actually the buttons should be teal")[0]?.category, "correction");
  assert.equal(extractMemories("That's wrong, the total is 42 dollars")[0]?.content, "the total is 42 dollars");
});

test("memory: ordinary questions/requests store nothing", () => {
  assert.deepEqual(extractMemories("Build a todo app with categories"), []);
  assert.deepEqual(extractMemories("Who created NEXLY AI?"), []);
  assert.deepEqual(extractMemories("Explain how caching works"), []);
});

test("memory: sensitive content is NEVER stored (keys, passwords, emails, cards)", () => {
  assert.equal(containsSensitiveMemory("my key is sk-1234567890abcdef"), true);
  assert.deepEqual(extractMemories("Remember that my API key is sk-1234567890abcdef"), []);
  assert.deepEqual(extractMemories("Remember that the password is hunter2x"), []);
  assert.deepEqual(extractMemories("Remember that her email is someone@example.com"), []);
  assert.deepEqual(extractMemories("Remember that the card is 4111 1111 1111 1111"), []);
  // A benign preference right next to a secret is still dropped whole.
  assert.deepEqual(extractMemories("I prefer blue buttons, my password is secret123"), []);
});

// ---------- Central wiring across modes/providers/fallbacks ----------

test("engine: identity block is in BOTH provider system prompts (tool flow + conversational)", async () => {
  const src = await read("src/lib/agent/engine.ts");
  assert.ok((src.match(/founderIdentityPrompt\(\)/g) || []).length >= 2, "identity block in buildSystemPrompt + conversational prompt");
  assert.match(src, /founder-local|verified founder identity/, "local founder branch exists");
  assert.match(src, /candidates\[0\]\.provider === "local"/);
});

test("engine: founder-local intercept precedes plan/build branches and touches no files", async () => {
  const src = await read("src/lib/agent/engine.ts");
  const interceptAt = src.indexOf('founderMatch && candidates[0].provider === "local"');
  const planAt = src.indexOf('candidates[0].provider === "local" && mode === "plan"');
  assert.ok(interceptAt > -1 && planAt > -1 && interceptAt < planAt, "founder intercept before plan-local branch");
  const slice = src.slice(interceptAt, interceptAt + 700);
  assert.doesNotMatch(slice, /generateProjectFiles|saveFileMap|runProjectBuild/, "identity answers never generate");
});

test("engine: local fallback responder checks founder before the web-search refusal", async () => {
  const src = await read("src/lib/agent/engine.ts");
  const fnAt = src.indexOf("function localChatResponse");
  const founderAt = src.indexOf("matchFounderQuery(prompt)", fnAt);
  const webAt = src.indexOf("isWebSearchRequest(prompt)", fnAt);
  assert.ok(founderAt > fnAt && webAt > founderAt, "founder branch first inside localChatResponse");
});

test("engine: history is bounded and injected into both provider flows; current prompt deduped", async () => {
  const src = await read("src/lib/agent/engine.ts");
  assert.match(src, /\.limit\(12\)/, "history bounded to 12 rows");
  assert.match(src, /slice\(0, 1200\)/, "each history entry truncated");
  assert.ok((src.match(/\.\.\.historyMessages/g) || []).length >= 2, "history in conversational + tool flows");
  assert.match(src, /prompt\.startsWith\(lastContent\)/, "trailing duplicate (already-persisted prompt) dropped");
});

test("engine: memory persists via project instructions and is acknowledged in every final", async () => {
  const src = await read("src/lib/agent/engine.ts");
  assert.match(src, /extractMemories\(prompt\)/);
  assert.match(src, /\.insert\(projectInstructions\)/);
  assert.equal((src.match(/finalizeText\(responseText\)/g) || []).length, 7, "6 final emits (incl. founder branch) + return value carry the memory note");
  assert.match(src, /Saved to this project's memory/);
});

test("engine: founder profile event fires only when assets are configured", async () => {
  const src = await read("src/lib/agent/engine.ts");
  assert.match(src, /if \(founderMatch\) \{\s*const founderProfile = await resolveFounderProfile\(\);/);
  assert.match(src, /founderProfileConfigured\(founderProfile\)/);
  assert.match(src, /type: "founder_profile"/);
});

test("agent route passes the active conversation for history context", async () => {
  const src = await read("src/app/api/projects/[id]/agent/route.ts");
  assert.match(src, /conversationId: conversation\.id/);
});

test("workspace renders the founder card only from the engine event (photo/linkedin when present)", async () => {
  const src = await read("src/components/WorkspaceClient.tsx");
  assert.match(src, /event\.type === "founder_profile"/);
  assert.match(src, /founderProfile\.photoUrl/);
  assert.match(src, /founderProfile\.linkedinUrl/);
  assert.match(src, /setFounderProfile\(null\)/, "card resets between runs/conversations");
});

test("no schema migration for identity/memory (reuses instructions + audit-free design)", async () => {
  const src = await read("src/db/schema.ts");
  assert.doesNotMatch(src, /founder|userMemories|memoryEntries/);
});
