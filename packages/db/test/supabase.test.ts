import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isAppRoleUser, migrate } from "../src/migrate";
import { TEST_APP_URL, TEST_OWNER_URL } from "./env";

/**
 * Migrates a database set up the way Supabase ships one: the owner is not a
 * superuser, pgcrypto lives in "extensions", and anon/authenticated are granted
 * every new table in public.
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

  it("recognises the app role in a pooler username", () => {
    expect(isAppRoleUser("resovia_app")).toBe(true);
    expect(isAppRoleUser("resovia_app.abcdefghijklmnopqrst")).toBe(true);
    expect(isAppRoleUser("postgres.abcdefghijklmnopqrst")).toBe(false);
  });
});
