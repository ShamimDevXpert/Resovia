-- New Supabase projects turn RLS on for every table created in public (event
-- trigger ensure_rls). The global tables were created without policies, so
-- there the app role could read no accounts or plans and nobody could sign in.
-- These policies let resovia_app through; its grants still decide what it may
-- do, and every other role stays locked out.
-- On plain Postgres (local, CI) RLS is off for these tables, so the policies
-- have no effect.
CREATE POLICY app_access ON "user" TO resovia_app USING (true) WITH CHECK (true);
CREATE POLICY app_access ON session TO resovia_app USING (true) WITH CHECK (true);
CREATE POLICY app_access ON account TO resovia_app USING (true) WITH CHECK (true);
CREATE POLICY app_access ON verification TO resovia_app USING (true) WITH CHECK (true);
CREATE POLICY app_read ON plans FOR SELECT TO resovia_app USING (true);
CREATE POLICY app_read ON permissions FOR SELECT TO resovia_app USING (true);
