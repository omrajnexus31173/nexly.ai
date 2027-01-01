import { cookies, headers } from "next/headers";
import { and, eq, gt } from "drizzle-orm";
import bcrypt from "bcryptjs";
import { db } from "@/db";
import { sessions, userSettings, users, type User } from "@/db/schema";
import { generateToken, sha256 } from "./security";

export const SESSION_COOKIE = "nexly_session";
const SESSION_DAYS = 14;

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 11);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export async function createSession(userId: string): Promise<string> {
  const raw = generateToken();
  await db.insert(sessions).values({
    userId,
    tokenHash: sha256(raw),
    expiresAt: new Date(Date.now() + SESSION_DAYS * 86_400_000),
  });
  const cookieStore = await cookies();
  const forwardedProto = (await headers()).get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  cookieStore.set(SESSION_COOKIE, raw, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_DAYS * 86400,
    // Secure whenever the deployment is behind TLS (edge proxies send
    // x-forwarded-proto) or the public URL is https; plain http dev stays
    // cookieless-broken-free on localhost.
    secure: forwardedProto === "https" || (process.env.NEXT_PUBLIC_APP_URL?.startsWith("https://") ?? false),
  });
  return raw;
}

export async function destroySession(): Promise<void> {
  const cookieStore = await cookies();
  const raw = cookieStore.get(SESSION_COOKIE)?.value;
  if (raw) {
    await db.delete(sessions).where(eq(sessions.tokenHash, sha256(raw)));
  }
  cookieStore.delete(SESSION_COOKIE);
}

export async function getCurrentUser(): Promise<User | null> {
  const cookieStore = await cookies();
  const raw = cookieStore.get(SESSION_COOKIE)?.value;
  if (!raw) return null;
  const tokenHash = sha256(raw);
  const rows = await db
    .select({ user: users })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, new Date())))
    .limit(1);
  return rows[0]?.user ?? null;
}

export async function ensureUserSettings(userId: string) {
  const existing = await db.select().from(userSettings).where(eq(userSettings.userId, userId)).limit(1);
  if (existing[0]) return existing[0];
  const [created] = await db.insert(userSettings).values({ userId }).onConflictDoNothing().returning();
  if (created) return created;
  const [fallback] = await db.select().from(userSettings).where(eq(userSettings.userId, userId)).limit(1);
  return fallback;
}

export function sanitizeUser(user: User) {
  return { id: user.id, email: user.email, name: user.name, avatarUrl: user.avatarUrl, createdAt: user.createdAt };
}

export class ApiAuthError extends Error {
  status: number;
  constructor(message: string, status = 401) {
    super(message);
    this.status = status;
  }
}

export async function requireApiUser(): Promise<User> {
  const user = await getCurrentUser();
  if (!user) throw new ApiAuthError("Authentication required", 401);
  await ensureUserSettings(user.id);
  return user;
}

export function apiErrorResponse(error: unknown): Response {
  if (error instanceof ApiAuthError) {
    return Response.json({ error: error.message }, { status: error.status });
  }
  console.error("API error:", error);
  const message = error instanceof Error ? error.message : "Unexpected server error";
  return Response.json({ error: message }, { status: 500 });
}
