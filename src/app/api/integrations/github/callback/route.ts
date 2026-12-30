import { getCurrentUser } from "@/lib/auth";
import { completeGithubOauth } from "@/lib/integrations/github";
import { verifyOAuthState } from "@/lib/security";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const user = await getCurrentUser();
  const code = url.searchParams.get("code");
  if (!user || !code) return Response.redirect(new URL("/settings?error=github_oauth_failed", url.origin));
  try {
    const stateUserId = verifyOAuthState("github", url.searchParams.get("state"));
    if (stateUserId !== user.id) throw new Error("OAuth state mismatch");
    await completeGithubOauth(user.id, code);
    return Response.redirect(new URL("/settings?connected=github", url.origin));
  } catch {
    return Response.redirect(new URL("/settings?error=github_oauth_failed", url.origin));
  }
}
