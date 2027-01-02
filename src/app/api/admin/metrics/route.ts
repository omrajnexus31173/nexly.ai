import { getCurrentUser } from "@/lib/auth";
import { fetchBetaMetrics } from "@/lib/admin-metrics";
import { isOwnerEmail } from "@/lib/beta-access";
import { apiErrorResponse } from "@/lib/security";

export const dynamic = "force-dynamic";

/**
 * Owner-only beta metrics. The owner identity is the server-side
 * `NEXLY_OWNER_EMAILS` env allowlist — not a client-submitted value and
 * not a users-table role (none exists). When the allowlist is unset,
 * nobody (including real users) can read metrics: 403 for everyone.
 * Metrics contain counts and model names only — no emails, no message
 * content, no API keys, no feedback text.
 */
export async function GET() {
  try {
    const user = await getCurrentUser();
    if (!user) return Response.json({ error: "Sign in required." }, { status: 401 });
    if (!isOwnerEmail(user.email)) return Response.json({ error: "Owner access required." }, { status: 403 });
    const metrics = await fetchBetaMetrics();
    return Response.json(metrics);
  } catch (error) {
    return apiErrorResponse(error);
  }
}
