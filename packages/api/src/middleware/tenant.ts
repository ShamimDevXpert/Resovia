import { ROLE_PERMISSIONS, featuresFor, isRoleKey, type PlanCode } from "@resovia/core";
import { activeImpersonation, loadBillingStatus, schema, withTenant, withUser } from "@resovia/db";
import { and, eq } from "drizzle-orm";
import { getCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import { ApiError } from "../lib/errors";
import type { AppEnv } from "../types";

export const TENANT_HEADER = "x-tenant-id";
export const TENANT_COOKIE = "resovia_tenant";
/** Platform admin support view: the impersonation session id (httpOnly). */
export const IMPERSONATION_COOKIE = "resovia_impersonation";
const READS = new Set(["GET", "HEAD", "OPTIONS"]);
/** Writes still allowed for a read-only business: paying is how it gets out. */
const READ_ONLY_ALLOWED = /^\/api\/v1\/billing(\/|$)/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Resolves the tenant for a signed-in user: `X-Tenant-Id` header, then the
 * `resovia_tenant` cookie, then the user's first active membership. Loads the
 * membership, role and subscription, and validates `:propertyId` when present.
 */
export const resolveTenant = createMiddleware<AppEnv>(async (c, next) => {
  const user = c.get("user");
  if (!user) throw new ApiError(401, "unauthenticated", "Sign in to continue.");

  const impersonationId = user.isPlatformAdmin
    ? (getCookie(c, IMPERSONATION_COOKIE) ?? null)
    : null;
  const impersonation =
    impersonationId && UUID.test(impersonationId)
      ? await withUser({ userId: user.id }, (tx) =>
          activeImpersonation(tx, impersonationId, user.id),
        )
      : null;

  const requested = c.req.header(TENANT_HEADER) ?? getCookie(c, TENANT_COOKIE) ?? null;
  if (requested && !UUID.test(requested))
    throw new ApiError(400, "bad_tenant", "Invalid tenant id.");

  const memberships = await withUser({ userId: user.id }, (tx) =>
    tx
      .select({
        id: schema.memberships.id,
        tenantId: schema.memberships.tenantId,
        propertyIds: schema.memberships.propertyIds,
        roleKey: schema.roles.key,
      })
      .from(schema.memberships)
      .innerJoin(schema.roles, eq(schema.roles.id, schema.memberships.roleId))
      .where(and(eq(schema.memberships.userId, user.id), eq(schema.memberships.status, "active"))),
  );

  // Support view: the admin acts as the business owner would see it, read-only.
  const membership = impersonation
    ? {
        id: `impersonation:${impersonation.id}`,
        tenantId: impersonation.tenantId,
        propertyIds: null,
        roleKey: "owner",
      }
    : requested
      ? memberships.find((m) => m.tenantId === requested)
      : memberships[0];
  if (!membership) {
    throw new ApiError(
      403,
      "no_membership",
      requested ? "You are not a member of this business." : "You have no business yet.",
    );
  }
  if (!isRoleKey(membership.roleKey)) throw new ApiError(403, "unknown_role", "Unknown role.");

  const propertyId = c.req.param("propertyId") ?? null;
  const tenantId = membership.tenantId;

  const loaded = await withTenant({ tenantId, userId: user.id }, async (tx) => {
    if (propertyId) {
      if (!UUID.test(propertyId)) throw new ApiError(400, "bad_property", "Invalid property id.");
      const [p] = await tx
        .select({ id: schema.properties.id })
        .from(schema.properties)
        .where(eq(schema.properties.id, propertyId));
      if (!p) throw new ApiError(404, "property_not_found", "Property not found.");
      if (membership.propertyIds && !membership.propertyIds.includes(propertyId)) {
        throw new ApiError(403, "property_forbidden", "You do not have access to this property.");
      }
    }
    return loadBillingStatus(tx);
  });
  const sub = loaded.sub;
  const billing = loaded.status ?? {
    state: "active" as const,
    readOnly: false,
    dueSince: null,
    graceEndsAt: null,
  };

  if (!READS.has(c.req.method)) {
    if (impersonation) {
      throw new ApiError(
        403,
        "impersonation_read_only",
        "Support view is read-only. End it to make changes as yourself.",
      );
    }
    if (billing.readOnly && !READ_ONLY_ALLOWED.test(c.req.path)) {
      throw new ApiError(
        402,
        "subscription_read_only",
        "This business is read-only until the Resovia bill is paid. Your data is safe.",
        { state: billing.state, dueSince: billing.dueSince },
      );
    }
  }

  const subscription = {
    planCode: (sub?.planCode ?? "starter") as PlanCode,
    status: sub?.status ?? "trial",
    customFeatures: sub?.customFeatures ?? [],
  };

  c.set("tenant", {
    tenantId,
    userId: user.id,
    membershipId: membership.id,
    role: membership.roleKey,
    permissions: ROLE_PERMISSIONS[membership.roleKey],
    propertyIds: membership.propertyIds,
    propertyId,
    subscription,
    features: featuresFor(subscription),
    billing: {
      state: billing.state,
      readOnly: billing.readOnly,
      dueSince: billing.dueSince,
      graceEndsAt: billing.graceEndsAt,
    },
    impersonation: impersonation
      ? {
          sessionId: impersonation.id,
          adminUserId: user.id,
          reason: impersonation.reason,
          expiresAt: impersonation.expiresAt,
        }
      : null,
  });
  c.set("tx", (fn) => withTenant({ tenantId, userId: user.id, propertyId }, fn));
  await next();
});
