import fs from "node:fs/promises";
import path from "node:path";
import { getCurrentUser } from "@/lib/auth";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return new Response("Unauthorized", { status: 401 });
  const sqlContent = await fs.readFile(path.join(process.cwd(), "src/db/0001_rls.sql"), "utf8");
  return new Response(sqlContent, { headers: { "Content-Type": "text/sql; charset=utf-8", "Content-Disposition": 'attachment; filename="nexly-rls-policies.sql"' } });
}
