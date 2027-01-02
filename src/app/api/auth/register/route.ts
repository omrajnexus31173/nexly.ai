import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { users } from "@/db/schema";
import { createSession, hashPassword, sanitizeUser } from "@/lib/auth";
import { createUserWelcomeProject } from "@/lib/demo";
import { checkInviteCode, inviteGateEnabled } from "@/lib/beta-access";
import { apiErrorResponse, rateLimit, recordAudit } from "@/lib/security";

const registerSchema = z.object({ name: z.string().trim().min(2).max(80), email: z.string().trim().email().max(180), password: z.string().min(8).max(120), inviteCode: z.string().trim().max(120).optional() });

export async function POST(request: Request) {
  try {
    const ip = request.headers.get("x-forwarded-for")?.split(",")[0] || "local";
    const limit = rateLimit(`register:${ip}`, 8, 300_000);
    if (!limit.allowed) return Response.json({ error: `Too many attempts. Retry in ${limit.retryAfter}s` }, { status: 429 });
    const parsed = registerSchema.safeParse(await request.json());
    if (!parsed.success) return Response.json({ error: parsed.error.issues[0]?.message || "Invalid registration details" }, { status: 400 });
    if (!checkInviteCode(parsed.data.inviteCode ?? null)) {
      return Response.json({ error: inviteGateEnabled() ? "This beta is invite-only. Enter the invite code you received, or contact the owner for access." : "Invalid invite code." }, { status: 403 });
    }
    const email = parsed.data.email.toLowerCase();
    const [existing] = await db.select().from(users).where(eq(users.email, email)).limit(1);
    if (existing) return Response.json({ error: "An account with this email already exists." }, { status: 409 });
    const [user] = await db.insert(users).values({ email, name: parsed.data.name, passwordHash: await hashPassword(parsed.data.password) }).returning();
    await createSession(user.id);
    await createUserWelcomeProject(user.id);
    await recordAudit(user.id, null, "user.registered", { viaInvite: inviteGateEnabled() });
    return Response.json({ user: sanitizeUser(user) }, { status: 201 });
  } catch (error) { return apiErrorResponse(error); }
}
