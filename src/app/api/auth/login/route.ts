import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { users } from "@/db/schema";
import { createSession, sanitizeUser, verifyPassword } from "@/lib/auth";
import { apiErrorResponse, rateLimit, recordAudit } from "@/lib/security";

const loginSchema = z.object({ email: z.string().trim().email(), password: z.string().min(1) });

export async function POST(request: Request) {
  try {
    const ip = request.headers.get("x-forwarded-for")?.split(",")[0] || "local";
    const limit = rateLimit(`login:${ip}`, 15, 300_000);
    if (!limit.allowed) return Response.json({ error: `Too many sign-in attempts. Retry in ${limit.retryAfter}s` }, { status: 429 });
    const parsed = loginSchema.safeParse(await request.json());
    if (!parsed.success) return Response.json({ error: "Enter a valid email and password." }, { status: 400 });
    const email = parsed.data.email.toLowerCase();
    const [user] = await db.select().from(users).where(eq(users.email, email)).limit(1);
    if (!user || !(await verifyPassword(parsed.data.password, user.passwordHash))) {
      return Response.json({ error: "Invalid email or password." }, { status: 401 });
    }
    await createSession(user.id);
    await recordAudit(user.id, null, "user.logged_in", {});
    return Response.json({ user: sanitizeUser(user) });
  } catch (error) { return apiErrorResponse(error); }
}
