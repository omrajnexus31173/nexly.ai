// Honest generation-tier classification (Phase 0).
//
// The tier is derived from the recorded generation source — never guessed.
//   template:*  -> deterministic local template starter (sample data, no backend)
//   provider:*  -> built by a user-configured AI provider, verified by isolated build
//   ai:*        -> same as provider:* (alias kept for forward compatibility)
// Anything else (including legacy unstamped projects) is "unknown" and must
// not be labelled — no badge, no claim.

export function projectGenerationTier(generationSource: string | null | undefined): string {
  const source = (generationSource || "").trim();
  if (source.startsWith("template:")) return "template-starter";
  if (source.startsWith("provider:") || source.startsWith("ai:")) return "ai-generated";
  return "";
}

export function generationSourceKind(generationSource: string | null | undefined): "template" | "provider" | "unknown" {
  const source = (generationSource || "").trim();
  if (source.startsWith("template:")) return "template";
  if (source.startsWith("provider:") || source.startsWith("ai:")) return "provider";
  return "unknown";
}
