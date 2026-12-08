import type { Feature, Permission } from "@resovia/core";
import { createMiddleware } from "hono/factory";
import {
  audit,
  idempotency,
  requireAuth,
  requireFeature,
  requirePermission,
  resolveTenant,
} from "../middleware";
import type { AppEnv } from "../types";

/**
 * The CLAUDE.md chain with a read permission for GET and a write permission for
 * every other method: auth → tenant → permission → feature → idempotency → audit.
 */
export function moduleGuard(opts: { read: Permission; write: Permission; feature: Feature }) {
  const canRead = requirePermission(opts.read);
  const canWrite = requirePermission(opts.write);
  const byMethod = createMiddleware<AppEnv>((c, next) =>
    c.req.method === "GET" || c.req.method === "HEAD" ? canRead(c, next) : canWrite(c, next),
  );
  return [
    requireAuth,
    resolveTenant,
    byMethod,
    requireFeature(opts.feature),
    idempotency,
    audit,
  ] as const;
}
