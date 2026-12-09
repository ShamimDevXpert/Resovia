import * as SQLite from "expo-sqlite";

/*
 * One SQLite file on the phone: the offline write queue, a cache of the last
 * screens loaded (so the app opens offline) and small preferences.
 */

let db: SQLite.SQLiteDatabase | null = null;

export const getDb = (): SQLite.SQLiteDatabase => {
  if (db) return db;
  db = SQLite.openDatabaseSync("resovia-staff.db");
  db.execSync(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS queue (
      id TEXT PRIMARY KEY NOT NULL,
      idem_key TEXT NOT NULL,
      method TEXT NOT NULL,
      path TEXT NOT NULL,
      body TEXT NOT NULL,
      tenant_id TEXT,
      label TEXT NOT NULL,
      scope TEXT,
      created_at INTEGER NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      next_at INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      error TEXT
    );
    CREATE INDEX IF NOT EXISTS queue_order ON queue (created_at);
    CREATE TABLE IF NOT EXISTS cache (
      key TEXT PRIMARY KEY NOT NULL,
      value TEXT NOT NULL,
      saved_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS prefs (
      key TEXT PRIMARY KEY NOT NULL,
      value TEXT NOT NULL
    );
  `);
  return db;
};

export const getPref = (key: string): string | null =>
  getDb().getFirstSync<{ value: string }>("SELECT value FROM prefs WHERE key = ?", key)?.value ??
  null;

export const setPref = (key: string, value: string | null) => {
  if (value === null) getDb().runSync("DELETE FROM prefs WHERE key = ?", key);
  else
    getDb().runSync(
      "INSERT INTO prefs (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      key,
      value,
    );
};

/** Sign-out: nothing of the last person stays on a shared phone. */
export const wipeLocalData = () => {
  getDb().execSync("DELETE FROM queue; DELETE FROM cache;");
};
