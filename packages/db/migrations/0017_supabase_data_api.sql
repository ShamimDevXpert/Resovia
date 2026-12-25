-- Supabase serves the public schema over its Data API (REST and GraphQL) to the
-- anon and authenticated roles, and by default grants them every new table.
-- The anon key is public, and the Better Auth tables (user, session, account,
-- verification) have no RLS, so those grants would expose them. Resovia never
-- uses the Data API: all access goes through resovia_app and /api/v1.
-- On plain Postgres (local, CI) these roles don't exist and this does nothing.
DO $$
DECLARE
  r text;
BEGIN
  FOR r IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated') LOOP
    EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', r);
    EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %I', r);
    EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM %I', r);
    -- Tables that later migrations create.
    EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM %I', r);
    EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM %I', r);
    EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM %I', r);
  END LOOP;
END $$;
