import { schema } from "@resovia/db";
import { and, eq, lt } from "drizzle-orm";
import { createMiddleware } from "hono/factory";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { ApiError } from "../lib/errors";
import { sha256 } from "../lib/tokens";
import type { AppEnv } from "../types";

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);
export const IDEMPOTENCY_HEADER = "idempotency-key";
export const REPLAY_HEADER = "idempotent-replayed";

/**
 * With an `Idempotency-Key` header on a write, the first response is stored per
 * tenant for 24h and replayed for retries with the same key and body.
 * Same key + different body → 422. Same key while the first is running → 409.
 */
export const idempotency = createMiddleware<AppEnv>(async (c, next) => {
  const key = c.req.header(IDEMPOTENCY_HEADER);
  if (!key || !MUTATING.has(c.req.method)) return next();
  if (key.length > 200)
    throw new ApiError(400, "bad_idempotency_key", "Idempotency-Key is too long.");

  const { tenantId } = c.get("tenant");
  const tx = c.get("tx");
  const body = await c.req.raw.clone().text();
  const requestHash = sha256(`${c.req.method} ${c.req.path}\n${body}`);
  const where = and(
    eq(schema.idempotencyKeys.tenantId, tenantId),
    eq(schema.idempotencyKeys.key, key),
  );

  const claimed = await tx(async (t) => {
    await t.delete(schema.idempotencyKeys).where(and(where, sqlExpired()));
    const rows = await t
      .insert(schema.idempotencyKeys)
      .values({
        tenantId,
        key,
        method: c.req.method,
        path: c.req.path,
        requestHash,
        lockedAt: new Date(),
      })
      .onConflictDoNothing()
      .returning();
    if (rows.length) return { claimed: true as const };
    const [existing] = await t.select().from(schema.idempotencyKeys).where(where);
    return { claimed: false as const, existing };
  });

  if (!claimed.claimed) {
    const existing = claimed.existing;
    if (!existing) throw new ApiError(409, "idempotency_conflict", "Retry the request.");
    if (existing.requestHash !== requestHash) {
      throw new ApiError(
        422,
        "idempotency_mismatch",
        "This Idempotency-Key was used with a different request.",
      );
    }
    if (existing.statusCode == null) {
      throw new ApiError(409, "idempotency_in_progress", "The original request is still running.");
    }
    c.header(REPLAY_HEADER, "true");
    return c.json(existing.responseBody ?? null, existing.statusCode as ContentfulStatusCode);
  }

  try {
    await next();
  } catch (err) {
    await tx((t) => t.delete(schema.idempotencyKeys).where(where));
    throw err;
  }

  const status = c.res.status;
  if (status >= 500) {
    await tx((t) => t.delete(schema.idempotencyKeys).where(where));
    return;
  }
  let responseBody: unknown = null;
  try {
    responseBody = await c.res.clone().json();
  } catch {
    responseBody = null;
  }
  await tx((t) =>
    t
      .update(schema.idempotencyKeys)
      .set({ statusCode: status, responseBody, lockedAt: null })
      .where(where),
  );
});

/** Expired keys are cleared lazily when the same key is reused. */
function sqlExpired() {
  return lt(schema.idempotencyKeys.expiresAt, new Date());
}
