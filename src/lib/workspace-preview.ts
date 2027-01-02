/**
 * Preview-panel visibility for the conversational workspace.
 *
 * The rule this module encodes (single source of truth, unit-tested):
 *
 * - Selecting Build mode, opening a project, sending an ordinary message,
 *   or receiving an ordinary reply NEVER reveals the preview.
 * - The preview is revealed only by real build state:
 *   1. existing output when the workspace loads (files, builds, or a
 *      stored preview version — i.e. the project was already built), or
 *   2. actual generation starting during this session — the engine's
 *      `diff` / `build` SSE events, or a `done` event reporting changed
 *      files — or the user explicitly pressing Run build.
 * - Once revealed it stays revealed for the session (sticky latch): it
 *   must not flicker away during ordinary conversation.
 *
 * Mode *selection* is intentionally not an input here: modes are
 * conversational stances, not execution. Chat/Plan never emit diff/build
 * events; Build only emits them when files are actually generated or
 * changed (a provider that merely discusses in Build mode produces
 * neither, and the preview correctly stays hidden).
 */
import type { OperatingMode } from "@/lib/types";

export interface BuildOutputSignals {
  fileCount: number;
  buildCount: number;
  previewVersion: number;
}

/** True when the project already carries real build output/state. */
export function hasExistingBuildOutput(signals: BuildOutputSignals): boolean {
  return signals.fileCount > 0 || signals.buildCount > 0 || signals.previewVersion > 0;
}

/**
 * True when an agent-stream event means project generation/build
 * execution has actually started (files written or a build verified),
 * as opposed to conversation about building. `final`, `delta`, `status`,
 * `model`, `tool`, `fallback`, `error`, and `plan` events never reveal
 * the preview on their own — read-only tool calls (list/read/search)
 * must not either. A `done` event counts only when it reports changed
 * paths (belt-and-braces for paths where verification failed to emit).
 */
export function eventStartsBuild(event: { type: string; changedPaths?: string[] }): boolean {
  if (event.type === "diff" || event.type === "build") return true;
  if (event.type === "done") return Boolean(event.changedPaths?.length);
  return false;
}

/**
 * Initial mode for a freshly opened workspace.
 * - Projects with files: Chat (existing behavior).
 * - A brand-new conversation (nothing built, nothing said — the
 *   conversation-first "New Project" landing): Chat, so the user can
 *   discuss before anything is generated; switching to Build is one tap.
 * - Legacy empty projects that were already started (e.g. plan-first
 *   projects awaiting approval, which carry messages): Build, preserving
 *   the previous behavior for those.
 */
export function initialWorkspaceMode(signals: BuildOutputSignals & { messageCount: number }): OperatingMode {
  if (signals.fileCount > 0) return "chat";
  if (signals.buildCount === 0 && signals.previewVersion === 0 && signals.messageCount === 0) return "chat";
  return "build";
}

export interface TemplatePrefill {
  prompt: string;
  name: string | null;
  stack: string | null;
}

/**
 * Landing-page template cards link to `/projects/new?prompt=…&name=…&stack=…`.
 * Parse that intent from a query string. Returns null when there is no
 * prompt to prefill (plain "New Project" click).
 */
export function readTemplatePrefill(search: string): TemplatePrefill | null {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const prompt = (params.get("prompt") || "").trim();
  if (!prompt) return null;
  return {
    prompt,
    name: (params.get("name") || "").trim() || null,
    stack: (params.get("stack") || "").trim() || null,
  };
}
