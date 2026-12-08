import { ROLE_PERMISSIONS, featuresFor, isRoleKey, type PlanCode } from "@resovia/core";
import { schema, withTenant, withUser } from "@resovia/db";
import { and, eq } from "drizzle-orm";
import { getCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import { ApiError } from "../lib/errors";
import type { AppEnv } from "../types";

export const TENANT_HEADER = "x-tenant-id";
export const TENANT_COOKIE = "resovia_tenant";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Resolves the tenant for a signed-in user: `X-Tenant-Id` header, then the
 * `resovia_tenant` cookie, then the user's first active membership. Loads the
 * membership, role and subscription, and validates `:propertyId` when present.
 */
export const resolveTenant = createMiddleware<AppEnv>(async (c, next) => {
  const user = c.get("user");
  if (!user) throw new ApiError(401, "unauthenticated", "Sign in to continue.");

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

  const membership = requested ? memberships.find((m) => m.tenantId === requested) : memberships[0];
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

  const sub = await withTenant({ tenantId, userId: user.id }, async (tx) => {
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
    const [s] = await tx.select().from(schema.subscriptions).limit(1);
    return s;
  });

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
  });
  c.set("tx", (fn) => withTenant({ tenantId, userId: user.id, propertyId }, fn));
  await next();
});
