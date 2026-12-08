import { Pool as NeonPool } from "@neondatabase/serverless";
import { drizzle as drizzleNeon } from "drizzle-orm/neon-serverless";
import { drizzle as drizzlePg, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema/index";

export type Schema = typeof schema;
export type Db = NodePgDatabase<Schema>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

const isNeon = (url: string) => /\.neon\.tech|neon\.build/.test(url);

export function createDb(url: string): { db: Db; close: () => Promise<void> } {
  if (isNeon(url)) {
    const pool = new NeonPool({ connectionString: url });
    // The neon-serverless driver is API-compatible with node-postgres for our use.
    const db = drizzleNeon({ client: pool, schema, casing: "snake_case" }) as unknown as Db;
    return { db, close: () => pool.end() };
  }
  const pool = new pg.Pool({ connectionString: url, max: 10 });
  const db = drizzlePg({ client: pool, schema, casing: "snake_case" });
  return { db, close: () => pool.end() };
}

let shared: ReturnType<typeof createDb> | undefined;

/** App-role database (RLS enforced). Reads DATABASE_URL. */
export function getDb(): Db {
  if (!shared) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    shared = createDb(url);
  }
  return shared.db;
}
