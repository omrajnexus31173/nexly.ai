import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { integrations } from "@/db/schema";
import { requireApiUser } from "@/lib/auth";
import { apiErrorResponse, encryptSecret, recordAudit } from "@/lib/security";

export async function GET() {
  try {
    const user = await requireApiUser();
    const [row] = await db.select().from(integrations).where(and(eq(integrations.userId, user.id), eq(integrations.provider, "supabase"))).limit(1);
    const meta = (row?.metadata || {}) as Record<string, unknown>;
    return Response.json({
      primaryDatabase: "PostgreSQL (Supabase-compatible schema with RLS policies applied)",
      connected: Boolean(row),
      projectUrl: typeof meta.projectUrl === "string" ? meta.projectUrl : null,
      hasServiceRoleKey: Boolean(row?.accessTokenEncrypted),
    });
  } catch (error) { return apiErrorResponse(error); }
}

export async function POST(request: Request) {
  try {
    const user = await requireApiUser();
    const body = await request.json();
    const projectUrl = String(body.projectUrl || "").trim().replace(/\/+$/, "");
    const anonKey = String(body.anonKey || "").trim();
    const serviceRoleKey = String(body.serviceRoleKey || "").trim();
    if (!/^https:\/\/[a-zA-Z0-9.-]+$/.test(projectUrl) || !projectUrl.includes("supabase.co")) {
      return Response.json({ error: "Enter a valid Supabase project URL (https://...supabase.co)" }, { status: 400 });
    }
    if (!anonKey) return Response.json({ error: "Supabase publishable/anon key is required." }, { status: 400 });
    const metadata = { projectUrl, hasAnonKey: true, authMode: "credentials" };
    await db.insert(integrations).values({ userId: user.id, provider: "supabase", accessTokenEncrypted: encryptSecret(serviceRoleKey || anonKey), username: new URL(projectUrl).hostname, metadata }).onConflictDoUpdate({
      target: [integrations.userId, integrations.provider],
      set: { accessTokenEncrypted: encryptSecret(serviceRoleKey || anonKey), username: new URL(projectUrl).hostname, metadata, updatedAt: new Date() },
    });
    await recordAudit(user.id, null, "supabase.connected", { projectUrl });
    return Response.json({ connected: true, projectUrl, hasServiceRoleKey: Boolean(serviceRoleKey) });
  } catch (error) { return apiErrorResponse(error); }
}

export async function DELETE() {
  try {
    const user = await requireApiUser();
    await db.delete(integrations).where(and(eq(integrations.userId, user.id), eq(integrations.provider, "supabase")));
    return Response.json({ ok: true });
  } catch (error) { return apiErrorResponse(error); }
}
