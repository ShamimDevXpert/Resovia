import {
  PERMISSIONS,
  PLAN_CODES,
  PLAN_FEATURES,
  PLAN_LABELS,
  ROLE_KEYS,
  ROLE_LABELS,
  ROLE_PERMISSIONS,
} from "@resovia/core";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { Db } from "./client";
import * as s from "./schema/index";

/**
 * Upserts global catalogue rows from @resovia/core (plans' module lists,
 * permissions, system roles and their permissions). Prices are never
 * overwritten: they are edited in the plans table. Runs after every migrate.
 */
export async function syncCatalog(db: Db): Promise<void> {
  await db.transaction(async (tx) => {
    for (const [i, code] of PLAN_CODES.entries()) {
      const modules = code === "custom" ? [] : [...PLAN_FEATURES[code]];
      await tx
        .insert(s.plans)
        .values({ code, name: PLAN_LABELS[code].en, modules, sort: i })
        .onConflictDoUpdate({
          target: s.plans.code,
          set: { name: PLAN_LABELS[code].en, modules, sort: i, updatedAt: sql`now()` },
        });
    }
    for (const key of PERMISSIONS) {
      await tx.insert(s.permissions).values({ key, description: key }).onConflictDoNothing();
    }
    for (const key of ROLE_KEYS) {
      const existing = await tx
        .select()
        .from(s.roles)
        .where(and(eq(s.roles.key, key), isNull(s.roles.tenantId)));
      const role =
        existing[0] ??
        (
          await tx
            .insert(s.roles)
            .values({ key, name: ROLE_LABELS[key].en, isSystem: true })
            .returning()
        )[0]!;
      await tx.delete(s.rolePermissions).where(eq(s.rolePermissions.roleId, role.id));
      await tx
        .insert(s.rolePermissions)
        .values(ROLE_PERMISSIONS[key].map((permissionKey) => ({ roleId: role.id, permissionKey })));
    }
  });
}
