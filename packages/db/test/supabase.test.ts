import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isAppRoleUser, migrate } from "../src/migrate";
import { TEST_APP_URL, TEST_OWNER_URL } from "./env";

/**
 * Migrates a database set up the way Supabase ships one: the owner is not a
 * superuser, pgcrypto lives in "extensions", anon/authenticated are granted
 * every new table in public, and an event trigger turns RLS on for each of them.
 */
const DB = "resovia_test_supabase";
const OWNER = "resovia_test_sb_owner";
const at = (base: string, database: string, user?: string) => {
  const url = new URL(base);
  url.pathname = `/${database}`;
  if (user) {
    url.username = user;
    url.password = user;
  }
  return url.toString();
};
const admin = new pg.Client({ connectionString: at(TEST_OWNER_URL, "postgres") });
let owner: pg.Client;

beforeAll(async () => {
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
  await admin.query(`DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${OWNER}') THEN
      CREATE ROLE ${OWNER} LOGIN PASSWORD '${OWNER}' CREATEDB CREATEROLE BYPASSRLS;
    END IF;
  END $$`);
  // resovia_app already exists in this cluster, created by the superuser.
  await admin.query(`GRANT resovia_app TO ${OWNER} WITH ADMIN OPTION`);
  await admin.query(`CREATE DATABASE ${DB} OWNER ${OWNER}`);
  owner = new pg.Client({ connectionString: at(TEST_OWNER_URL, DB, OWNER) });
  await owner.connect();
  await owner.query(`CREATE SCHEMA extensions; CREATE EXTENSION pgcrypto SCHEMA extensions`);
  for (const kind of ["TABLES", "SEQUENCES", "FUNCTIONS"]) {
    await owner.query(
      `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON ${kind} TO anon, authenticated`,
    );
  }
  // Only a superuser can create event triggers.
  const superuser = new pg.Client({ connectionString: at(TEST_OWNER_URL, DB) });
  await superuser.connect();
  try {
    await superuser.query(`CREATE FUNCTION public.rls_auto_enable() RETURNS event_trigger
      LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
      DECLARE cmd record;
      BEGIN
        FOR cmd IN SELECT * FROM pg_event_trigger_ddl_commands()
          WHERE object_type IN ('table', 'partitioned table') AND schema_name = 'public'
        LOOP
          EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', cmd.object_identity);
        END LOOP;
      END $$`);
    await superuser.query(`CREATE EVENT TRIGGER ensure_rls ON ddl_command_end
      WHEN TAG IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      EXECUTE FUNCTION public.rls_auto_enable()`);
  } finally {
    await superuser.end();
  }
  await migrate(at(TEST_OWNER_URL, DB, OWNER), at(TEST_APP_URL, DB));
}, 60_000);

afterAll(async () => {
  await owner?.end();
  await admin.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
  await admin.query(`DROP ROLE IF EXISTS ${OWNER}`);
  await admin.end();
});

const readable = `SELECT r.role, c.relname FROM pg_class c
  CROSS JOIN (VALUES ('anon'), ('authenticated')) AS r(role)
  WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm')
    AND has_table_privilege(r.role, c.oid, 'SELECT, INSERT, UPDATE, DELETE')`;

describe("on a Supabase-style database", () => {
  it("keeps every table away from the public Data API roles", async () => {
    expect((await owner.query(readable)).rows).toEqual([]);
  });

  it("keeps tables from later migrations away too", async () => {
    await owner.query("CREATE TABLE later_table (id int)");
    expect((await owner.query(readable)).rows).toEqual([]);
  });

  it("lets the app role connect, with RLS returning no rows without a tenant", async () => {
    const app = new pg.Client({ connectionString: at(TEST_APP_URL, DB) });
    await app.connect();
    try {
      await owner.query(`INSERT INTO tenants (name, slug) VALUES ('T', 't')`);
      expect((await app.query("SELECT 1 FROM plans")).rowCount).toBeGreaterThan(0);
      expect((await app.query("SELECT 1 FROM tenants")).rowCount).toBe(0);
    } finally {
      await app.end();
    }
  });

  it("lets the app role use the global tables that Supabase turns RLS on for", async () => {
    const app = new pg.Client({ connectionString: at(TEST_APP_URL, DB) });
    await app.connect();
    try {
      await app.query("BEGIN");
      await app.query(`INSERT INTO "user" (id, name, email) VALUES ('u1', 'U', 'u@example.test')`);
      await app.query(`INSERT INTO session (id, token, user_id, expires_at)
        VALUES ('s1', 'tok', 'u1', now() + interval '1 day')`);
      await app.query(`INSERT INTO account (id, account_id, provider_id, user_id)
        VALUES ('a1', 'u1', 'credential', 'u1')`);
      await app.query(`INSERT INTO verification (id, identifier, value, expires_at)
        VALUES ('v1', 'i', 'x', now() + interval '1 day')`);
      for (const table of ['"user"', "session", "account", "verification"]) {
        expect((await app.query(`UPDATE ${table} SET updated_at = now()`)).rowCount).toBe(1);
      }
      for (const table of ["session", "account", "verification"]) {
        expect((await app.query(`DELETE FROM ${table}`)).rowCount).toBe(1);
      }
      expect((await app.query("SELECT 1 FROM permissions")).rowCount).toBeGreaterThan(0);
      await expect(app.query("DELETE FROM plans")).rejects.toThrow(/permission denied/);
    } finally {
      await app.query("ROLLBACK");
      await app.end();
    }
  });

  it("leaves no table with RLS on and no policy", async () => {
    const { rows } = await owner.query(`SELECT c.relname FROM pg_class c
      WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
        AND c.relrowsecurity AND c.relname <> 'later_table'
        AND NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid)`);
    expect(rows).toEqual([]);
  });

  it("recognises the app role in a pooler username", () => {
    expect(isAppRoleUser("resovia_app")).toBe(true);
    expect(isAppRoleUser("resovia_app.abcdefghijklmnopqrst")).toBe(true);
    expect(isAppRoleUser("postgres.abcdefghijklmnopqrst")).toBe(false);
  });
});
