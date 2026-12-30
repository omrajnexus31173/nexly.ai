import { createSession, sanitizeUser } from "@/lib/auth";
import { createIsolatedDemoUser } from "@/lib/demo";
import { apiErrorResponse, rateLimit, recordAudit } from "@/lib/security";

export async function POST(request: Request) {
  try {
    const ip = request.headers.get("x-forwarded-for")?.split(",")[0] || "local";
    const limit = rateLimit(`demo:${ip}`, 12, 300_000);
    if (!limit.allowed) return Response.json({ error: "Demo rate limit reached. Try again shortly." }, { status: 429 });
    const user = await createIsolatedDemoUser();
    await createSession(user.id);
    await recordAudit(user.id, null, "user.demo_session", {});
    return Response.json({ user: sanitizeUser(user) });
  } catch (error) { return apiErrorResponse(error); }
}
