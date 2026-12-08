import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { schema, withTenant, withUser } from "@resovia/db";
import { and, eq, inArray } from "drizzle-orm";
import { ApiError } from "../lib/errors";
import { requireAuth, resolveTenant } from "../middleware";
import type { AppEnv } from "../types";
import {
  PropertySchema,
  RoleKeySchema,
  SubscriptionSchema,
  errorResponses,
  toProperty,
} from "./schemas";

const MeSchema = z
  .object({
    user: z.object({
      id: z.string(),
      name: z.string(),
      email: z.string(),
      phoneNumber: z.string().nullable(),
      isPlatformAdmin: z.boolean(),
      locale: z.string(),
    }),
    memberships: z.array(
      z.object({ tenantId: z.uuid(), tenantName: z.string(), role: z.string() }),
    ),
    current: z
      .object({
        tenantId: z.uuid(),
        tenantName: z.string(),
        role: RoleKeySchema,
        permissions: z.array(z.string()),
        subscription: SubscriptionSchema,
        features: z.array(z.string()),
        properties: z.array(PropertySchema),
      })
      .nullable(),
  })
  .openapi("Me");

const route = createRoute({
  method: "get",
  path: "/me",
  tags: ["Account"],
  summary: "The signed-in user, their businesses and the current tenant's plan and properties",
  responses: {
    200: { content: { "application/json": { schema: MeSchema } }, description: "OK" },
    ...errorResponses,
  },
});

export const me = new OpenAPIHono<AppEnv>();
me.use("/me", requireAuth, async (c, next) => {
  try {
    await resolveTenant(c, next);
  } catch (err) {
    if (err instanceof ApiError && err.code === "no_membership") return next();
    throw err;
  }
});
me.openapi(route, async (c) => {
  const user = c.get("user")!;
  const memberships = await withUser({ userId: user.id }, (tx) =>
    tx
      .select({
        tenantId: schema.tenants.id,
        tenantName: schema.tenants.name,
        role: schema.roles.key,
      })
      .from(schema.memberships)
      .innerJoin(schema.tenants, eq(schema.tenants.id, schema.memberships.tenantId))
      .innerJoin(schema.roles, eq(schema.roles.id, schema.memberships.roleId))
      .where(and(eq(schema.memberships.userId, user.id), eq(schema.memberships.status, "active"))),
  );

  const t = c.var.tenant as AppEnv["Variables"]["tenant"] | undefined;
  let current: z.infer<typeof MeSchema>["current"] = null;
  if (t) {
    const props = await withTenant({ tenantId: t.tenantId, userId: user.id }, (tx) =>
      t.propertyIds
        ? tx.select().from(schema.properties).where(inArray(schema.properties.id, t.propertyIds))
        : tx.select().from(schema.properties).orderBy(schema.properties.createdAt),
    );
    current = {
      tenantId: t.tenantId,
      tenantName: memberships.find((m) => m.tenantId === t.tenantId)?.tenantName ?? "",
      role: t.role,
      permissions: [...t.permissions],
      subscription: {
        planCode: t.subscription.planCode,
        status: t.subscription.status ?? "trial",
        customFeatures: [...(t.subscription.customFeatures ?? [])],
      },
      features: [...t.features],
      properties: props.map(toProperty),
    };
  }

  return c.json(
    {
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        phoneNumber: user.phoneNumber ?? null,
        isPlatformAdmin: Boolean(user.isPlatformAdmin),
        locale: user.locale ?? "en",
      },
      memberships,
      current,
    },
    200,
  );
});
