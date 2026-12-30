-- NEXLY PostgreSQL / Supabase Row Level Security policy migration.
-- Every tenant-scoped table carries user_id (directly or via project_id).
-- For a least-privilege Supabase or PostgreSQL role, create role nexly_app NOBYPASSRLS,
-- grant table privileges, and run SET LOCAL ROLE nexly_app; SELECT set_config('app.user_id', '<uuid>', true);
-- before tenant queries. The application also scopes all Drizzle queries by user_id.

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nexly_app') THEN
    CREATE ROLE nexly_app NOLOGIN NOBYPASSRLS;
  END IF;
END $$;

GRANT USAGE ON SCHEMA public TO nexly_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO nexly_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO nexly_app;

ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_instructions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_builds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_checkpoints ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.provider_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.integrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.model_usage_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS projects_owner ON public.projects;
CREATE POLICY projects_owner ON public.projects
  USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid)
  WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

DROP POLICY IF EXISTS instructions_owner ON public.project_instructions;
CREATE POLICY instructions_owner ON public.project_instructions
  USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid)
  WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

DROP POLICY IF EXISTS files_owner ON public.project_files;
CREATE POLICY files_owner ON public.project_files
  USING (EXISTS (SELECT 1 FROM public.projects p WHERE p.id = project_id AND p.user_id = NULLIF(current_setting('app.user_id', true), '')::uuid))
  WITH CHECK (EXISTS (SELECT 1 FROM public.projects p WHERE p.id = project_id AND p.user_id = NULLIF(current_setting('app.user_id', true), '')::uuid));

DROP POLICY IF EXISTS messages_owner ON public.project_messages;
CREATE POLICY messages_owner ON public.project_messages
  USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid)
  WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

DROP POLICY IF EXISTS builds_owner ON public.project_builds;
CREATE POLICY builds_owner ON public.project_builds
  USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid)
  WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

DROP POLICY IF EXISTS checkpoints_owner ON public.project_checkpoints;
CREATE POLICY checkpoints_owner ON public.project_checkpoints
  USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid)
  WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

DROP POLICY IF EXISTS credentials_owner ON public.provider_credentials;
CREATE POLICY credentials_owner ON public.provider_credentials
  USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid)
  WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

DROP POLICY IF EXISTS integrations_owner ON public.integrations;
CREATE POLICY integrations_owner ON public.integrations
  USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid)
  WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

DROP POLICY IF EXISTS usage_owner ON public.model_usage_logs;
CREATE POLICY usage_owner ON public.model_usage_logs
  USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid)
  WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

DROP POLICY IF EXISTS audit_owner ON public.audit_logs;
CREATE POLICY audit_owner ON public.audit_logs
  USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid OR user_id IS NULL)
  WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);
