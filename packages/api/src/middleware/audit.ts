import { schema } from "@resovia/db";
import { createMiddleware } from "hono/factory";
import { routePath } from "hono/route";
import type { AppEnv } from "../types";
import { REPLAY_HEADER } from "./idempotency";

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * After a successful write, appends one audit_logs row. Handlers describe the
 * change with `c.set("audit", { entity, entityId, before, after })`; otherwise
 * the route path is used. Replayed idempotent responses are not audited twice.
 */
export const audit = createMiddleware<AppEnv>(async (c, next) => {
  await next();
  if (!MUTATING.has(c.req.method) || c.res.status >= 400) return;
  if (c.res.headers.get(REPLAY_HEADER) === "true") return;

  const tenant = c.get("tenant");
  const meta = c.get("audit");
  await c.get("tx")((tx) =>
    tx.insert(schema.auditLogs).values({
      tenantId: tenant.tenantId,
      propertyId: tenant.propertyId,
      actorUserId: tenant.userId,
      action: meta?.action ?? `${c.req.method.toLowerCase()} ${routePath(c, -1)}`,
      entity: meta?.entity ?? routePath(c, -1),
      entityId: meta?.entityId ?? null,
      before: meta?.before ?? null,
      after: meta?.after ?? null,
      ip: c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
      userAgent: c.req.header("user-agent") ?? null,
      requestId: c.get("requestId"),
    }),
  );
});
