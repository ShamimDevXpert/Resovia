import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { syncCatalog } from "./catalog";
import { createDb } from "./client";

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

/**
 * Applies migrations/*.sql in filename order as the owner role, once each.
 * Plain SQL (not the drizzle journal) so parallel feature branches can each add
 * a numbered file without journal conflicts.
 */
export async function migrate(ownerUrl: string, appUrl?: string): Promise<string[]> {
  const client = new pg.Client({ connectionString: ownerUrl });
  await client.connect();
  const applied: string[] = [];
  try {
    await client.query(`CREATE SCHEMA IF NOT EXISTS app`);
    await client.query(
      `CREATE TABLE IF NOT EXISTS app.schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`,
    );
    const done = new Set(
      (await client.query<{ name: string }>(`SELECT name FROM app.schema_migrations`)).rows.map(
        (r) => r.name,
      ),
    );
    const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith(".sql")).sort();
    for (const file of files) {
      if (done.has(file)) continue;
      const sql = (await readFile(join(MIGRATIONS_DIR, file), "utf8")).replaceAll(
        "--> statement-breakpoint",
        "",
      );
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query(`INSERT INTO app.schema_migrations (name) VALUES ($1)`, [file]);
        await client.query("COMMIT");
        applied.push(file);
      } catch (err) {
        await client.query("ROLLBACK");
        throw new Error(`Migration ${file} failed: ${(err as Error).message}`, { cause: err });
      }
    }
    if (appUrl) await syncAppRoleLogin(client, appUrl);
  } finally {
    await client.end();
  }
  const owner = createDb(ownerUrl);
  try {
    await syncCatalog(owner.db);
  } finally {
    await owner.close();
  }
  return applied;
}

/** The app role, alone or as the Supabase pooler spells it: resovia_app.<project-ref>. */
export const isAppRoleUser = (username: string) => /^resovia_app(\.[a-z0-9]+)?$/.test(username);

/** Give resovia_app the login password from DATABASE_URL. */
async function syncAppRoleLogin(client: pg.Client, appUrl: string) {
  const url = new URL(appUrl);
  if (!isAppRoleUser(url.username) || !url.password) return;
  const pw = decodeURIComponent(url.password).replaceAll("'", "''");
  // Concurrent ALTER ROLE from another database's migration can fail with
  // "tuple concurrently updated" (XX000); the other writer sets the same value.
  for (let attempt = 1; ; attempt++) {
    try {
      await client.query(`ALTER ROLE resovia_app LOGIN PASSWORD '${pw}'`);
      return;
    } catch (err) {
      if ((err as { code?: string }).code !== "XX000" || attempt >= 3) throw err;
      await new Promise((r) => setTimeout(r, 50 * attempt));
    }
  }
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const owner = process.env.DATABASE_URL_OWNER;
  if (!owner) throw new Error("DATABASE_URL_OWNER is required to run migrations");
  const applied = await migrate(
    owner,
    process.env.SYNC_APP_ROLE === "false" ? undefined : process.env.DATABASE_URL,
  );
  console.info(applied.length ? `Applied: ${applied.join(", ")}` : "Database is up to date");
}
