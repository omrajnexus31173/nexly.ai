import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { parseFeedbackBody } from "@/lib/feedback";
import { apiErrorResponse, rateLimit, recordAudit } from "@/lib/security";

const feedbackSchema = z.object({
  category: z.string().max(40),
  message: z.string().max(4000),
  excerpt: z.string().max(2000).optional(),
  // Only a literal boolean true counts as consent (enforced again
  // server-side in parseFeedbackBody).
  consent: z.boolean().optional(),
}).passthrough();

export async function POST(request: Request) {
  try {
    const user = await getCurrentUser();
    if (!user) return Response.json({ error: "Sign in to send feedback." }, { status: 401 });
    const limit = rateLimit(`feedback:${user.id}`, 10, 3_600_000);
    if (!limit.allowed) return Response.json({ error: "Feedback rate limit reached. Please wait a little before sending more." }, { status: 429 });

    const parsed = feedbackSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return Response.json({ error: "Invalid feedback payload." }, { status: 400 });

    const result = parseFeedbackBody(parsed.data);
    if (!result.ok) return Response.json({ error: result.error }, { status: 400 });

    const { category, message, excerpt, consentGiven } = result.value;
    // Stored ONLY in the private audit log; nothing is published, and no
    // conversation/document/API-key data is attached automatically.
    await recordAudit(user.id, null, "user_feedback", {
      category,
      message,
      excerpt, // null unless the user explicitly consented
      consentGiven,
      via: "workspace",
    });
    return Response.json({ ok: true });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
