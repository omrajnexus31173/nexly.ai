import { inviteGateEnabled } from "@/lib/beta-access";

/**
 * Public, read-only: tells the auth page whether registration currently
 * requires an invite code, so the invite field can be shown only then.
 * Exposes nothing else (no codes, no counts).
 */
export async function GET() {
  return Response.json({ inviteOnly: inviteGateEnabled() });
}
