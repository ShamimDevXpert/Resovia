import { getDb } from "../db";
import type { QueuedWrite, QueueStore } from "./core";

type Row = {
  id: string;
  idem_key: string;
  method: QueuedWrite["method"];
  path: string;
  body: string;
  tenant_id: string | null;
  label: string;
  scope: string | null;
  created_at: number;
  attempts: number;
  next_at: number;
  status: QueuedWrite["status"];
  error: string | null;
};

const toWrite = (r: Row): QueuedWrite => ({
  id: r.id,
  key: r.idem_key,
  method: r.method,
  path: r.path,
  body: JSON.parse(r.body) as unknown,
  tenantId: r.tenant_id,
  label: r.label,
  scope: r.scope,
  createdAt: r.created_at,
  attempts: r.attempts,
  nextAt: r.next_at,
  status: r.status,
  error: r.error,
});

const COLUMNS: Partial<Record<keyof QueuedWrite, string>> = {
  attempts: "attempts",
  nextAt: "next_at",
  status: "status",
  error: "error",
};

/** The queue on disk: survives the app being closed or the phone restarting. */
export const sqliteStore = (): QueueStore => ({
  add: async (w) => {
    await getDb().runAsync(
      `INSERT INTO queue (id, idem_key, method, path, body, tenant_id, label, scope, created_at, attempts, next_at, status, error)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      w.id,
      w.key,
      w.method,
      w.path,
      JSON.stringify(w.body ?? {}),
      w.tenantId,
      w.label,
      w.scope,
      w.createdAt,
      w.attempts,
      w.nextAt,
      w.status,
      w.error,
    );
  },
  list: async () =>
    (await getDb().getAllAsync<Row>("SELECT * FROM queue ORDER BY created_at, rowid")).map(toWrite),
  update: async (id, patch) => {
    const sets: string[] = [];
    const values: (string | number | null)[] = [];
    for (const [k, v] of Object.entries(patch) as [keyof QueuedWrite, unknown][]) {
      const col = COLUMNS[k];
      if (!col) continue;
      sets.push(`${col} = ?`);
      values.push(v as string | number | null);
    }
    if (sets.length === 0) return;
    await getDb().runAsync(`UPDATE queue SET ${sets.join(", ")} WHERE id = ?`, ...values, id);
  },
  remove: async (id) => {
    await getDb().runAsync("DELETE FROM queue WHERE id = ?", id);
  },
});
