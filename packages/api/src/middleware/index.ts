export { audit } from "./audit";
export { loadSession, requireAuth } from "./auth";
export { idempotency, IDEMPOTENCY_HEADER, REPLAY_HEADER } from "./idempotency";
export { requireFeature } from "./require-feature";
export { requirePermission, requireRole } from "./require-role";
export { IMPERSONATION_COOKIE, resolveTenant, TENANT_COOKIE, TENANT_HEADER } from "./tenant";

import type { Feature, Permission, RoleKey } from "@resovia/core";
import { audit } from "./audit";
import { requireAuth } from "./auth";
import { idempotency } from "./idempotency";
import { requireFeature } from "./require-feature";
import { requirePermission, requireRole } from "./require-role";
import { resolveTenant } from "./tenant";

export type GuardOptions = {
  roles?: RoleKey[];
  permission?: Permission;
  feature?: Feature;
};

/**
 * The full chain for a tenant route, in the order CLAUDE.md requires:
 * auth → tenant → requireRole → requireFeature → idempotency → audit.
 */
export function guard(opts: GuardOptions = {}) {
  return [
    requireAuth,
    resolveTenant,
    ...(opts.roles ? [requireRole(...opts.roles)] : []),
    ...(opts.permission ? [requirePermission(opts.permission)] : []),
    ...(opts.feature ? [requireFeature(opts.feature)] : []),
    idempotency,
    audit,
  ] as const;
}
