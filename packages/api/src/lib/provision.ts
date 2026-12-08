import { PROPERTY_DEFAULTS, type RoleKey } from "@resovia/core";
import { schema, withTenant, type Tx } from "@resovia/db";
import { and, eq, isNull } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { slugify } from "./tokens";

export async function systemRoleId(tx: Tx, key: RoleKey): Promise<string> {
  const [role] = await tx
    .select({ id: schema.roles.id })
    .from(schema.roles)
    .where(and(eq(schema.roles.key, key), isNull(schema.roles.tenantId)));
  if (!role) throw new Error(`System role ${key} is missing; run migrations (catalogue sync).`);
  return role.id;
}

/**
 * Creates a tenant, its trial subscription, its first property and the
 * owner's membership. The tenant id is generated first so every insert runs
 * under RLS with that id; no bypass is needed.
 */
export async function provisionTenant(input: { userId: string; businessName: string }) {
  const tenantId = randomUUID();
  const slugBase = slugify(input.businessName);
  return withTenant({ tenantId, userId: input.userId }, async (tx) => {
    await tx.insert(schema.tenants).values({
      id: tenantId,
      name: input.businessName,
      slug: `${slugBase}-${tenantId.slice(0, 6)}`,
    });
    await tx.insert(schema.subscriptions).values({
      tenantId,
      planCode: "starter",
      status: "trial",
      trialEndsAt: new Date(Date.now() + 14 * 86_400_000),
    });
    const [property] = await tx
      .insert(schema.properties)
      .values({
        tenantId,
        type: "hotel",
        name: input.businessName,
        slug: slugBase,
        timezone: PROPERTY_DEFAULTS.timezone,
        currency: PROPERTY_DEFAULTS.currency,
        vatBps: PROPERTY_DEFAULTS.vatBps,
        serviceChargeBps: PROPERTY_DEFAULTS.serviceChargeBps,
        onboardingStep: "type",
      })
      .returning({ id: schema.properties.id });
    await tx.insert(schema.memberships).values({
      tenantId,
      userId: input.userId,
      roleId: await systemRoleId(tx, "owner"),
    });
    await tx.insert(schema.auditLogs).values({
      tenantId,
      actorUserId: input.userId,
      action: "tenant.created",
      entity: "tenant",
      entityId: tenantId,
      after: { name: input.businessName, propertyId: property!.id },
    });
    return { tenantId, propertyId: property!.id };
  });
}
