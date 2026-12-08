import pg from "pg";
import { migrate } from "../migrate";

/**
 * Test helper: (re)create a dedicated database, migrate it from scratch and
 * return owner/app URLs for it. Each package uses its own database name so
 * Turborepo can run package test suites in parallel.
 */
export async function createTestDatabase(name: string) {
  const ownerBase = new URL(
    process.env.TEST_DATABASE_URL_OWNER ?? "postgres://postgres:postgres@localhost:5432/postgres",
  );
  const appBase = new URL(
    process.env.TEST_DATABASE_URL ?? "postgres://resovia_app:resovia_app@localhost:5432/postgres",
  );
  const admin = new pg.Client({ connectionString: ownerBase.toString() });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await admin.query(`CREATE DATABASE "${name}"`);
  await admin.end();

  const ownerUrl = new URL(ownerBase);
  ownerUrl.pathname = `/${name}`;
  const appUrl = new URL(appBase);
  appUrl.pathname = `/${name}`;
  await migrate(ownerUrl.toString(), appUrl.toString());
  return { ownerUrl: ownerUrl.toString(), appUrl: appUrl.toString() };
}
