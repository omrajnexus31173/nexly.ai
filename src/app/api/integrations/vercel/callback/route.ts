import { getCurrentUser } from "@/lib/auth";
import { completeVercelOauth } from "@/lib/integrations/vercel";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const user = await getCurrentUser();
  const code = url.searchParams.get("code");
  if (!user || !code) return Response.redirect(new URL("/settings?error=vercel_oauth_failed", url.origin));
  try {
    const stateRaw = url.searchParams.get("state");
    const decoded = stateRaw ? JSON.parse(Buffer.from(stateRaw, "base64url").toString("utf8")) as { userId?: string } : null;
    if (!decoded || decoded.userId !== user.id) throw new Error("OAuth state mismatch");
    await completeVercelOauth(user.id, code);
    return Response.redirect(new URL("/settings?connected=vercel", url.origin));
  } catch {
    return Response.redirect(new URL("/settings?error=vercel_oauth_failed", url.origin));
  }
}
