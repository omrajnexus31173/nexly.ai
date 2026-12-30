import { destroySession } from "@/lib/auth";
import { apiErrorResponse } from "@/lib/security";

export async function POST() {
  try {
    await destroySession();
    return Response.json({ ok: true });
  } catch (error) { return apiErrorResponse(error); }
}
