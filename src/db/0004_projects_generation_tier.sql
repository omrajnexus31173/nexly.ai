-- NEXLY migration 0004: production compatibility for generation-tier columns.
-- Forward-only fix for databases provisioned before 0003 (e.g. production
-- Supabase, where 0003 was never applied): adds the exact columns defined by
-- src/db/0003_generation_tier.sql and src/db/schema.ts. Additive and
-- backward-compatible: existing rows keep working (generation_source ''
-- = unstamped/unknown tier, capability_tier 'template-starter' default).
-- Safe to run repeatedly. Apply with:
--   psql "$DATABASE_URL" -f src/db/0004_projects_generation_tier.sql
-- (never via drizzle-kit push, which would drop RLS — see drizzle.config.ts).

ALTER TABLE public.projects
  ADD COLUMN IF NOT EXISTS generation_source text NOT NULL DEFAULT '';

ALTER TABLE public.projects
  ADD COLUMN IF NOT EXISTS capability_tier text NOT NULL DEFAULT 'template-starter';
