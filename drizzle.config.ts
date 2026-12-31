import { defineConfig } from "drizzle-kit";

// DATABASE_URL is read from the environment so the same config works against
// local Postgres, Supabase (pooler connection string), or any hosted Postgres.
// Never commit real credentials here.
//
// WARNING: `drizzle-kit push` RECREATES changed tables and silently drops RLS
// enablement/policies (verified in this project). After EVERY push, re-apply
// the idempotent migrations, in this order:
//   psql "$DATABASE_URL" -f src/db/0000_schema.sql   (fresh databases only)
//   psql "$DATABASE_URL" -f src/db/0001_rls.sql
//   psql "$DATABASE_URL" -f src/db/0002_conversations_assets.sql
//   psql "$DATABASE_URL" -f src/db/0003_generation_tier.sql
//   psql "$DATABASE_URL" -f src/db/0004_projects_generation_tier.sql
// The files are fully idempotent (IF NOT EXISTS / DROP POLICY IF EXISTS)
// and are also the canonical way to provision a fresh Supabase database.
const url =
  process.env.DATABASE_URL || "postgresql://postgres:postgres@127.0.0.1:5433/postgres";

if (process.env.NODE_ENV === "production" && /(127\.0\.0\.1|localhost)/.test(url)) {
  throw new Error(
    "DATABASE_URL points at a local PGlite/dev database in production. " +
      "Configure the Supabase pooler connection string instead (see README). " +
      "PGlite (scripts/dev-db.mjs) is strictly for local development."
  );
}

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./src/db/migrations",
  dbCredentials: { url },
});
