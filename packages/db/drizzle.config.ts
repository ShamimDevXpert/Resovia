import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/schema/index.ts",
  out: "./migrations",
  dbCredentials: {
    url: process.env.DATABASE_URL_OWNER ?? "postgres://postgres:postgres@localhost:5432/resovia",
  },
  casing: "snake_case",
});
