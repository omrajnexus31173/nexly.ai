import { getCurrentUser, sanitizeUser } from "@/lib/auth";
import { apiErrorResponse } from "@/lib/security";

export async function GET() {
  try {
    const user = await getCurrentUser();
    return Response.json({ user: user ? sanitizeUser(user) : null });
  } catch (error) { return apiErrorResponse(error); }
}
