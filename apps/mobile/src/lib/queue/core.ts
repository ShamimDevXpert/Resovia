import { ApiError, NetworkError, type Api, type Method } from "../api";

/*
 * The offline queue. Every write the app makes is stored first (on the phone,
 * in SQLite) with an Idempotency-Key, then sent. If the phone is offline or
 * the server is down it stays queued and is retried in order; the key makes a
 * retry of something that did reach the server a harmless replay.
 *
 * This file is pure (no React Native imports) so it is unit tested in Node.
 */

export type QueuedWrite = {
  id: string;
  /** Sent as Idempotency-Key on every attempt. */
  key: string;
  method: Exclude<Method, "GET">;
  path: string;
  body: unknown;
  tenantId: string | null;
  /** What the person did, for the Sync screen ("Room 204: tick Bed made"). */
  label: string;
  /** Groups writes for screens that show pending state, e.g. "hk_item:<taskId>". */
  scope: string | null;
  createdAt: number;
  attempts: number;
  /** Not before this time (backoff). */
  nextAt: number;
  status: "pending" | "failed";
  error: string | null;
};

export interface QueueStore {
  add(write: QueuedWrite): Promise<void>;
  /** Oldest first. */
  list(): Promise<QueuedWrite[]>;
  update(id: string, patch: Partial<QueuedWrite>): Promise<void>;
  remove(id: string): Promise<void>;
}

/** In-memory store, for tests and as a fallback. */
export const memoryStore = (): QueueStore => {
  let rows: QueuedWrite[] = [];
  return {
    add: async (w) => {
      rows.push({ ...w });
    },
    list: async () => [...rows].sort((a, b) => a.createdAt - b.createdAt).map((r) => ({ ...r })),
    update: async (id, patch) => {
      rows = rows.map((r) => (r.id === id ? { ...r, ...patch } : r));
    },
    remove: async (id) => {
      rows = rows.filter((r) => r.id !== id);
    },
  };
};

export type Outcome =
  | { kind: "done"; data: unknown }
  /** Try again later: offline, server error, rate limit, or the first copy still running. */
  | { kind: "retry"; error: string }
  /** Signed out: keep everything and wait for sign-in. */
  | { kind: "auth"; error: string }
  /** The server refused it (validation, a rule, a conflict): retrying will not help. */
  | { kind: "failed"; error: string; code: string };

const RETRY_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);

export const classify = (err: unknown): Outcome => {
  if (err instanceof NetworkError) return { kind: "retry", error: err.message };
  if (err instanceof ApiError) {
    if (err.status === 401) return { kind: "auth", error: err.message };
    if (RETRY_STATUS.has(err.status) || err.code === "idempotency_in_progress")
      return { kind: "retry", error: err.message };
    return { kind: "failed", error: err.message, code: err.code };
  }
  return { kind: "retry", error: err instanceof Error ? err.message : String(err) };
};

/** 5 s, 10 s, 20 s … capped at 10 minutes. */
export const backoffMs = (attempts: number) =>
  Math.min(5_000 * 2 ** Math.max(0, attempts - 1), 600_000);

export type FlushResult = {
  sent: number;
  failed: number;
  remaining: number;
  blocked: "auth" | "offline" | null;
};

export type EnqueueInput = {
  method: QueuedWrite["method"];
  path: string;
  body?: unknown;
  tenantId: string | null;
  label: string;
  scope?: string | null;
};

export type SubmitResult =
  | { state: "sent"; data: unknown }
  | { state: "queued"; id: string }
  | { state: "failed"; error: string; code: string };

export class OfflineQueue {
  private flushing: Promise<FlushResult> | null = null;
  private listeners = new Set<() => void>();

  constructor(
    private readonly store: QueueStore,
    private readonly api: () => Api,
    private readonly newId: () => string,
    private readonly now: () => number = Date.now,
  ) {}

  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private changed() {
    for (const fn of this.listeners) fn();
  }

  list() {
    return this.store.list();
  }

  async enqueue(input: EnqueueInput): Promise<QueuedWrite> {
    const t = this.now();
    const write: QueuedWrite = {
      id: this.newId(),
      key: this.newId(),
      method: input.method,
      path: input.path,
      body: input.body ?? {},
      tenantId: input.tenantId,
      label: input.label,
      scope: input.scope ?? null,
      createdAt: t,
      attempts: 0,
      nextAt: t,
      status: "pending",
      error: null,
    };
    await this.store.add(write);
    this.changed();
    return write;
  }

  /**
   * Store the write, then try to send everything queued (this one included,
   * in order). Says whether this write reached the server.
   */
  async submit(input: EnqueueInput): Promise<SubmitResult> {
    const write = await this.enqueue(input);
    const find = async () => (await this.store.list()).find((w) => w.id === write.id);
    await this.flush();
    let after = await find();
    // A flush already running may have started before this write was stored.
    if (after && after.status === "pending" && after.attempts === 0) {
      await this.flush();
      after = await find();
    }
    if (!after) {
      const data = this.results.get(write.id);
      this.results.delete(write.id);
      return { state: "sent", data };
    }
    if (after.status === "failed") {
      return { state: "failed", error: after.error ?? "", code: this.codes.get(write.id) ?? "" };
    }
    return { state: "queued", id: write.id };
  }

  private results = new Map<string, unknown>();
  private codes = new Map<string, string>();

  /**
   * Send pending writes oldest first. Stops at the first one that must wait
   * (offline, backoff, signed out) so later writes never overtake earlier
   * ones. A refused write is marked failed and the rest carry on.
   */
  flush(opts: { force?: boolean } = {}): Promise<FlushResult> {
    this.flushing ??= this.run(opts.force ?? false).finally(() => {
      this.flushing = null;
    });
    return this.flushing;
  }

  private async run(force: boolean): Promise<FlushResult> {
    const result: FlushResult = { sent: 0, failed: 0, remaining: 0, blocked: null };
    const writes = (await this.store.list()).filter((w) => w.status === "pending");
    for (let i = 0; i < writes.length; i++) {
      const w = writes[i]!;
      if (!force && w.nextAt > this.now()) {
        result.blocked = "offline";
        result.remaining = writes.length - i;
        break;
      }
      let outcome: Outcome;
      try {
        const res = await this.api().request(w.method, w.path, {
          body: w.body,
          idempotencyKey: w.key,
          tenantId: w.tenantId,
        });
        outcome = { kind: "done", data: res.data };
      } catch (err) {
        outcome = classify(err);
      }
      if (outcome.kind === "done") {
        this.results.set(w.id, outcome.data);
        await this.store.remove(w.id);
        result.sent += 1;
      } else if (outcome.kind === "failed") {
        this.codes.set(w.id, outcome.code);
        await this.store.update(w.id, {
          status: "failed",
          error: outcome.error,
          attempts: w.attempts + 1,
        });
        result.failed += 1;
      } else {
        const attempts = w.attempts + 1;
        await this.store.update(w.id, {
          attempts,
          nextAt: this.now() + backoffMs(attempts),
          error: outcome.error,
        });
        result.blocked = outcome.kind === "auth" ? "auth" : "offline";
        result.remaining = writes.length - i;
        break;
      }
    }
    this.changed();
    return result;
  }

  /** Put a failed write back in line (e.g. after the manager fixed the cause). */
  async retry(id: string) {
    await this.store.update(id, { status: "pending", nextAt: this.now(), error: null });
    this.changed();
  }

  async discard(id: string) {
    await this.store.remove(id);
    this.changed();
  }
}
