import { getDb } from "./db";

/** Last good answer for a GET, keyed by business + path, so screens open offline. */
export const readCache = <T>(key: string): { value: T; savedAt: number } | null => {
  const row = getDb().getFirstSync<{ value: string; saved_at: number }>(
    "SELECT value, saved_at FROM cache WHERE key = ?",
    key,
  );
  return row ? { value: JSON.parse(row.value) as T, savedAt: row.saved_at } : null;
};

export const writeCache = (key: string, value: unknown) => {
  getDb().runSync(
    "INSERT INTO cache (key, value, saved_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, saved_at = excluded.saved_at",
    key,
    JSON.stringify(value),
    Date.now(),
  );
};
