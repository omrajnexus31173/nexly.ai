import { getCurrentUser } from "@/lib/auth";
import { getGithubAuthorizeUrl } from "@/lib/integrations/github";
import { apiErrorResponse } from "@/lib/security";

export async function GET(request: Request) {
  try {
    const user = await getCurrentUser();
    if (!user) return Response.redirect(new URL("/auth?next=/settings", request.url));
    const url = getGithubAuthorizeUrl(user.id);
    return Response.redirect(url);
  } catch (error) { return apiErrorResponse(error); }
}
