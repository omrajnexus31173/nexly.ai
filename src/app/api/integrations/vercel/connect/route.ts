import { getCurrentUser } from "@/lib/auth";
import { getVercelAuthorizeUrl } from "@/lib/integrations/vercel";
import { apiErrorResponse } from "@/lib/security";

export async function GET(request: Request) {
  try {
    const user = await getCurrentUser();
    if (!user) return Response.redirect(new URL("/auth?next=/settings", request.url));
    return Response.redirect(getVercelAuthorizeUrl(user.id));
  } catch (error) { return apiErrorResponse(error); }
}
