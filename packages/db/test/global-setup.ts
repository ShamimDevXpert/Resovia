import pg from "pg";
import { migrate } from "../src/migrate";
import { TEST_APP_URL, TEST_OWNER_URL } from "./env";

/** Recreate the test database's public schema and migrate it from scratch. */
export default async function setup() {
  const client = new pg.Client({ connectionString: TEST_OWNER_URL });
  await client.connect();
  await client.query(
    `DROP SCHEMA IF EXISTS public CASCADE; DROP SCHEMA IF EXISTS app CASCADE; CREATE SCHEMA public;`,
  );
  await client.end();
  await migrate(TEST_OWNER_URL, TEST_APP_URL);
}
