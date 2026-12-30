import { getCurrentUser } from "@/lib/auth";
import { completeVercelOauth } from "@/lib/integrations/vercel";
import { verifyOAuthState } from "@/lib/security";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const user = await getCurrentUser();
  const code = url.searchParams.get("code");
  if (!user || !code) return Response.redirect(new URL("/settings?error=vercel_oauth_failed", url.origin));
  try {
    const stateUserId = verifyOAuthState("vercel", url.searchParams.get("state"));
    if (stateUserId !== user.id) throw new Error("OAuth state mismatch");
    await completeVercelOauth(user.id, code);
    return Response.redirect(new URL("/settings?connected=vercel", url.origin));
  } catch {
    return Response.redirect(new URL("/settings?error=vercel_oauth_failed", url.origin));
  }
}
