-- Application role. No BYPASSRLS, does not own tables.
-- Login and password are set per environment (see src/migrate.ts for local/CI;
-- on Neon: ALTER ROLE resovia_app LOGIN PASSWORD '<secret>').
-- Roles are cluster-wide, so two databases migrating at once (parallel test
-- packages) can race between the check and the CREATE. Losing that race is fine.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'resovia_app') THEN
    CREATE ROLE resovia_app NOLOGIN NOBYPASSRLS;
  END IF;
EXCEPTION WHEN duplicate_object OR unique_violation THEN
  NULL;
END $$;

GRANT USAGE ON SCHEMA public, app TO resovia_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO resovia_app;

-- Global identity tables (Better Auth): full access, no RLS.
GRANT SELECT, INSERT, UPDATE, DELETE ON "user", session, account, verification TO resovia_app;

-- Global catalogues: read-only.
GRANT SELECT ON plans, permissions TO resovia_app;

-- Tenant tables: RLS decides which rows.
GRANT SELECT, INSERT, UPDATE, DELETE ON
  tenants, subscriptions, properties, outlets, roles, role_permissions,
  memberships, invitations, idempotency_keys
TO resovia_app;

-- Append-only: no UPDATE or DELETE.
GRANT SELECT, INSERT ON audit_logs TO resovia_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO resovia_app;

-- Accepting an invite happens before the user knows the tenant.
-- This SECURITY DEFINER lookup returns only the one matching, unexpired invitation.
CREATE OR REPLACE FUNCTION app.find_invitation(p_token_hash text)
RETURNS TABLE (id uuid, tenant_id uuid, role_id uuid, email text, phone_number text, name text, expires_at timestamptz, accepted_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT i.id, i.tenant_id, i.role_id, i.email, i.phone_number, i.name, i.expires_at, i.accepted_at
  FROM invitations i
  WHERE i.token_hash = p_token_hash
$$;
REVOKE ALL ON FUNCTION app.find_invitation(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.find_invitation(text) TO resovia_app;
