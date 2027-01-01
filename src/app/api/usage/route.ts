import { getMonthlyUsageSummary } from "@/lib/ai/providers";
import { ensureUserSettings, requireApiUser } from "@/lib/auth";
import { apiErrorResponse } from "@/lib/security";

/**
 * GET /api/usage — the signed-in user's own monthly AI usage summary.
 * Values are computed server-side from the usage ledger + the user's
 * configured budget on every request (no client-side caching of numbers,
 * nothing to tamper with); scoped strictly to the session user.
 */
export async function GET() {
  try {
    const user = await requireApiUser();
    await ensureUserSettings(user.id);
    const summary = await getMonthlyUsageSummary(user.id);
    return Response.json(summary, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
