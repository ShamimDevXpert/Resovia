import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { ROLE_LABELS, isRoleKey } from "@resovia/core";
import { schema } from "@resovia/db";
import { eq } from "drizzle-orm";
import { guard } from "../middleware";
import type { AppEnv } from "../types";
import { errorResponses } from "./schemas";

const RoleSchema = z
  .object({
    id: z.uuid(),
    key: z.string(),
    name: z.string(),
    nameBn: z.string().nullable(),
    isSystem: z.boolean(),
    permissions: z.array(z.string()),
  })
  .openapi("Role");

const roles = createRoute({
  method: "get",
  path: "/roles",
  tags: ["Team"],
  summary: "System and tenant roles with their permissions",
  responses: {
    200: { content: { "application/json": { schema: z.array(RoleSchema) } }, description: "OK" },
    ...errorResponses,
  },
});

export const team = new OpenAPIHono<AppEnv>();
team.use("/roles", ...guard());
team.openapi(roles, async (c) => {
  const rows = await c.var.tx((tx) =>
    tx
      .select({ role: schema.roles, permission: schema.rolePermissions.permissionKey })
      .from(schema.roles)
      .leftJoin(schema.rolePermissions, eq(schema.rolePermissions.roleId, schema.roles.id)),
  );
  const byId = new Map<string, z.infer<typeof RoleSchema>>();
  for (const { role, permission } of rows) {
    const entry = byId.get(role.id) ?? {
      id: role.id,
      key: role.key,
      name: role.name,
      nameBn: isRoleKey(role.key) ? ROLE_LABELS[role.key].bn : null,
      isSystem: role.isSystem,
      permissions: [],
    };
    if (permission) entry.permissions.push(permission);
    byId.set(role.id, entry);
  }
  return c.json([...byId.values()], 200);
});
