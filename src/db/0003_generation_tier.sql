-- NEXLY migration 0003: honest generation-source / capability-tier provenance.
-- Additive and backward-compatible: existing rows keep generation_source ''
-- (unstamped = unknown tier, never labelled). Safe to run repeatedly.

ALTER TABLE public.projects
  ADD COLUMN IF NOT EXISTS generation_source text NOT NULL DEFAULT '';

ALTER TABLE public.projects
  ADD COLUMN IF NOT EXISTS capability_tier text NOT NULL DEFAULT 'template-starter';
