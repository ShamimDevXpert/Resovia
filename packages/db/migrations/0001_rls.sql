-- Row level security for every tenant table.
-- The app connects as resovia_app (created in 0002), which does not own these tables,
-- so FORCE is belt-and-braces for the owner role too.
-- Policy shape (copy it for new tenant tables):
--   tenant_id = current_setting('app.tenant_id', true)::uuid

CREATE SCHEMA IF NOT EXISTS app;

CREATE OR REPLACE FUNCTION app.current_tenant_id() RETURNS uuid
  LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.tenant_id', true), '')::uuid $$;

CREATE OR REPLACE FUNCTION app.current_user_id() RETURNS text
  LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.user_id', true), '') $$;

-- tenants: your current tenant, or any tenant you are a member of (for the switcher).
ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenants FORCE ROW LEVEL SECURITY;
CREATE POLICY tenants_isolation ON tenants
  USING (
    id = app.current_tenant_id()
    OR id IN (SELECT m.tenant_id FROM memberships m WHERE m.user_id = app.current_user_id() AND m.status = 'active')
  )
  WITH CHECK (id = app.current_tenant_id());

-- Plain tenant tables.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['subscriptions','properties','outlets','invitations','audit_logs','idempotency_keys']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (tenant_id = app.current_tenant_id()) WITH CHECK (tenant_id = app.current_tenant_id())',
      t || '_isolation', t);
  END LOOP;
END $$;

-- memberships: tenant rows, plus a signed-in user's own rows across tenants.
ALTER TABLE memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE memberships FORCE ROW LEVEL SECURITY;
CREATE POLICY memberships_isolation ON memberships
  USING (tenant_id = app.current_tenant_id() OR user_id = app.current_user_id())
  WITH CHECK (tenant_id = app.current_tenant_id());

-- roles and role_permissions: system rows (tenant_id IS NULL) are readable by all,
-- tenant rows only by their tenant; the app can only write tenant rows.
ALTER TABLE roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE roles FORCE ROW LEVEL SECURITY;
CREATE POLICY roles_read ON roles FOR SELECT
  USING (tenant_id IS NULL OR tenant_id = app.current_tenant_id());
CREATE POLICY roles_write ON roles FOR ALL
  USING (tenant_id = app.current_tenant_id())
  WITH CHECK (tenant_id = app.current_tenant_id());

ALTER TABLE role_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE role_permissions FORCE ROW LEVEL SECURITY;
CREATE POLICY role_permissions_read ON role_permissions FOR SELECT
  USING (tenant_id IS NULL OR tenant_id = app.current_tenant_id());
CREATE POLICY role_permissions_write ON role_permissions FOR ALL
  USING (tenant_id = app.current_tenant_id())
  WITH CHECK (tenant_id = app.current_tenant_id());
