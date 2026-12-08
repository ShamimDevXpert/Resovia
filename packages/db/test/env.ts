/** Test database URLs. CI and local default to a Postgres on localhost. */
export const TEST_OWNER_URL =
  process.env.TEST_DATABASE_URL_OWNER ?? "postgres://postgres:postgres@localhost:5432/resovia_test";
export const TEST_APP_URL =
  process.env.TEST_DATABASE_URL ?? "postgres://resovia_app:resovia_app@localhost:5432/resovia_test";
