import type { AppType } from "@resovia/api";
import { hc } from "hono/client";

export type ApiClientOptions = {
  /** Origin of the web app, e.g. https://app.resovia.app. Empty = same origin (browser). */
  baseUrl?: string;
  /** Business to act on (sent as X-Tenant-Id). */
  tenantId?: string;
  /** Bearer token for the mobile app; the web app relies on the session cookie. */
  token?: string;
  fetch?: typeof fetch;
};

/** Typed client for /api/v1, inferred from the Hono app. Used by web now and mobile later. */
export function createApiClient(opts: ApiClientOptions = {}) {
  const headers: Record<string, string> = {};
  if (opts.tenantId) headers["x-tenant-id"] = opts.tenantId;
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  return hc<AppType>(opts.baseUrl ?? "", {
    headers,
    fetch: opts.fetch,
    init: { credentials: "include" },
  });
}

export type ApiClient = ReturnType<typeof createApiClient>;

/** Generate a fresh Idempotency-Key for a write. */
export function idempotencyKey(): string {
  return globalThis.crypto.randomUUID();
}
