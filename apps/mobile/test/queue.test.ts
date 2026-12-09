import { describe, expect, it } from "vitest";
import { ApiError, createApi, NetworkError, type Api } from "../src/lib/api";
import { backoffMs, classify, memoryStore, OfflineQueue } from "../src/lib/queue/core";

type Call = { method: string; path: string; key?: string; tenant?: string | null; body: unknown };

/** A fake server: answers from a script, records every call. */
const fakeApi = (script: ((c: Call) => unknown)[]) => {
  const calls: Call[] = [];
  const api: Api = {
    request: async (method, path, opts = {}) => {
      const c = { method, path, key: opts.idempotencyKey, tenant: opts.tenantId, body: opts.body };
      calls.push(c);
      const step = script.shift();
      if (!step) throw new Error("unexpected call");
      const data = step(c);
      return { status: 200, data: data as never, replayed: false };
    },
    get: async () => {
      throw new Error("not used");
    },
  };
  return { api, calls };
};

let n = 0;
const ids = () => `id-${++n}`;

const setup = (script: ((c: Call) => unknown)[], clock = { t: 1_000 }) => {
  const { api, calls } = fakeApi(script);
  const store = memoryStore();
  const q = new OfflineQueue(
    store,
    () => api,
    ids,
    () => clock.t,
  );
  return { q, calls, store, clock };
};

const write = (label: string) => ({
  method: "POST" as const,
  path: `/x/${label}`,
  body: { label },
  tenantId: "t1",
  label,
});

describe("offline queue", () => {
  it("sends at once when online and reports the answer", async () => {
    const { q, calls } = setup([() => ({ ok: 1 })]);
    const r = await q.submit(write("a"));
    expect(r).toEqual({ state: "sent", data: { ok: 1 } });
    expect(calls[0]).toMatchObject({ path: "/x/a", tenant: "t1", body: { label: "a" } });
    expect(calls[0]!.key).toBeTruthy();
    expect(await q.list()).toEqual([]);
  });

  it("keeps writes offline, in order, and resends with the same key", async () => {
    const offline = () => {
      throw new NetworkError();
    };
    const { q, calls, clock } = setup([offline, () => "a", () => "b", () => "c"]);
    expect((await q.submit(write("a"))).state).toBe("queued");
    // Still offline-backoff: b and c wait behind a without being tried.
    expect((await q.submit(write("b"))).state).toBe("queued");
    expect((await q.submit(write("c"))).state).toBe("queued");
    expect(calls).toHaveLength(1);
    const queued = await q.list();
    expect(queued.map((w) => w.label)).toEqual(["a", "b", "c"]);
    expect(queued[0]).toMatchObject({ attempts: 1, nextAt: 1_000 + 5_000 });

    clock.t += 5_000;
    const r = await q.flush();
    expect(r).toEqual({ sent: 3, failed: 0, remaining: 0, blocked: null });
    expect(calls.map((c) => c.path)).toEqual(["/x/a", "/x/a", "/x/b", "/x/c"]);
    // The retry of "a" carries the key of the first attempt.
    expect(calls[1]!.key).toBe(calls[0]!.key);
    expect(await q.list()).toEqual([]);
  });

  it("force-flushes when the connection comes back, ignoring backoff", async () => {
    const { q, calls } = setup([
      () => {
        throw new NetworkError();
      },
      () => "ok",
    ]);
    await q.submit(write("a"));
    expect((await q.flush()).blocked).toBe("offline");
    expect(calls).toHaveLength(1);
    expect((await q.flush({ force: true })).sent).toBe(1);
  });

  it("marks a refused write failed and carries on with the rest", async () => {
    const { q, clock } = setup([
      () => {
        throw new NetworkError();
      },
      () => {
        throw new ApiError(409, "already_checked_in", "You already checked in at 08:02.");
      },
      () => "b",
    ]);
    await q.submit(write("a"));
    await q.enqueue(write("b"));
    clock.t += 10_000;
    const r = await q.flush();
    expect(r).toMatchObject({ sent: 1, failed: 1 });
    const [failed] = await q.list();
    expect(failed).toMatchObject({
      label: "a",
      status: "failed",
      error: "You already checked in at 08:02.",
    });
    await q.discard(failed!.id);
    expect(await q.list()).toEqual([]);
  });

  it("reports a refusal straight back to the screen when online", async () => {
    const { q } = setup([
      () => {
        throw new ApiError(422, "location_required", "Turn on location to check in.");
      },
    ]);
    expect(await q.submit(write("a"))).toMatchObject({
      state: "failed",
      code: "location_required",
    });
  });

  it("waits for sign-in on 401 and never drops the write", async () => {
    const { q } = setup([
      () => {
        throw new ApiError(401, "unauthenticated", "Sign in to continue.");
      },
      () => "ok",
    ]);
    expect((await q.submit(write("a"))).state).toBe("queued");
    const [w] = await q.list();
    expect(w).toMatchObject({ status: "pending", attempts: 1 });
    expect((await q.flush({ force: true })).sent).toBe(1);
  });

  it("can put a failed write back in line", async () => {
    const { q } = setup([
      () => {
        throw new ApiError(409, "transition_refused", "Start cleaning first.");
      },
      () => "ok",
    ]);
    await q.submit(write("a"));
    const [w] = await q.list();
    await q.retry(w!.id);
    expect((await q.flush()).sent).toBe(1);
  });
});

describe("classify and backoff", () => {
  it("retries what may succeed later, fails what will not", () => {
    expect(classify(new NetworkError()).kind).toBe("retry");
    expect(classify(new ApiError(503, "x", "down")).kind).toBe("retry");
    expect(classify(new ApiError(429, "rate", "slow down")).kind).toBe("retry");
    expect(classify(new ApiError(409, "idempotency_in_progress", "running")).kind).toBe("retry");
    expect(classify(new ApiError(401, "unauthenticated", "x")).kind).toBe("auth");
    expect(classify(new ApiError(422, "validation_failed", "x")).kind).toBe("failed");
    expect(classify(new ApiError(402, "subscription_read_only", "x")).kind).toBe("failed");
  });

  it("doubles up to ten minutes", () => {
    expect([1, 2, 3, 4].map(backoffMs)).toEqual([5_000, 10_000, 20_000, 40_000]);
    expect(backoffMs(20)).toBe(600_000);
  });
});

describe("api client", () => {
  const fake = (status: number, body: unknown, headers: Record<string, string> = {}) => {
    const seen: { url: string; init: RequestInit }[] = [];
    const f = (async (url: string, init: RequestInit) => {
      seen.push({ url, init });
      return new Response(JSON.stringify(body), { status, headers });
    }) as unknown as typeof fetch;
    return { f, seen };
  };

  it("sends the bearer token, business and idempotency key", async () => {
    const { f, seen } = fake(200, { ok: true }, { "idempotent-replayed": "true" });
    const api = createApi({
      baseUrl: "https://app.example/",
      getToken: () => "tok",
      getTenantId: () => "ten",
      fetch: f,
    });
    const r = await api.request("POST", "/x", { body: { a: 1 }, idempotencyKey: "k1" });
    expect(r).toEqual({ status: 200, data: { ok: true }, replayed: true });
    expect(seen[0]!.url).toBe("https://app.example/api/v1/x");
    expect(seen[0]!.init.headers).toMatchObject({
      authorization: "Bearer tok",
      "x-tenant-id": "ten",
      "idempotency-key": "k1",
      "content-type": "application/json",
    });
  });

  it("turns error bodies into ApiError and tells the app on 401", async () => {
    let signedOut = false;
    const { f } = fake(401, { error: { code: "unauthenticated", message: "Sign in" } });
    const api = createApi({
      baseUrl: "https://app.example",
      getToken: () => null,
      getTenantId: () => null,
      fetch: f,
      onUnauthorized: () => {
        signedOut = true;
      },
    });
    await expect(api.get("/me")).rejects.toMatchObject({ status: 401, code: "unauthenticated" });
    expect(signedOut).toBe(true);
  });

  it("builds query strings and skips empty values", async () => {
    const { f, seen } = fake(200, {});
    const api = createApi({
      baseUrl: "https://a",
      getToken: () => null,
      getTenantId: () => null,
      fetch: f,
    });
    await api.get("/p", { date: "2026-12-09", q: "", x: undefined });
    expect(seen[0]!.url).toBe("https://a/api/v1/p?date=2026-12-09");
  });

  it("maps a dropped connection to NetworkError", async () => {
    const api = createApi({
      baseUrl: "https://a",
      getToken: () => null,
      getTenantId: () => null,
      fetch: (async () => {
        throw new TypeError("Network request failed");
      }) as unknown as typeof fetch,
    });
    await expect(api.get("/me")).rejects.toBeInstanceOf(NetworkError);
  });
});
