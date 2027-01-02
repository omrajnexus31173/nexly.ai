/**
 * Beta access control — deliberately env-driven, no new tables:
 *
 * - Invitations: when `BETA_INVITE_CODES` is set (comma-separated codes),
 *   registration requires one of those codes. Unset/empty = registration
 *   open to everyone (today's behavior; the beta gate is opt-in). Codes
 *   are compared via SHA-256 digests with timingSafeEqual so response
 *   timing does not leak prefix matches. Revocation = remove a code from
 *   the env var (Vercel redeploy applies env changes). Generate codes
 *   with a CSPRNG, e.g. `openssl rand -hex 16`.
 * - Owner identity: `NEXLY_OWNER_EMAILS` (comma-separated). There is no
 *   role column in the users table, and inventing admin privileges from
 *   anything weaker (user id lists submitted by clients, etc.) would be
 *   insecure — the server env allowlist is the authority. Unset = no
 *   owners = owner-only surfaces (metrics) stay closed.
 */
import { createHash, timingSafeEqual } from "node:crypto";

export function parseEnvList(raw: string | undefined | null): string[] {
  if (!raw) return [];
  return raw.split(",").map((s) => s.trim()).filter(Boolean);
}

function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

/** True when invite-only registration is switched on. */
export function inviteGateEnabled(): boolean {
  return parseEnvList(process.env.BETA_INVITE_CODES).length > 0;
}

/**
 * Validate an invite code against the env allowlist. Returns true when
 * the gate is disabled (open registration) or the code matches.
 */
export function checkInviteCode(code: string | null | undefined): boolean {
  const codes = parseEnvList(process.env.BETA_INVITE_CODES);
  if (codes.length === 0) return true;
  const candidate = String(code || "").trim();
  if (!candidate) return false;
  const candidateDigest = digest(candidate);
  return codes.some((expected) => timingSafeEqual(candidateDigest, digest(expected)));
}

/** True when the email is on the server-side owner allowlist. */
export function isOwnerEmail(email: string | null | undefined): boolean {
  const owners = parseEnvList(process.env.NEXLY_OWNER_EMAILS).map((e) => e.toLowerCase());
  if (owners.length === 0) return false;
  return owners.includes(String(email || "").trim().toLowerCase());
}
