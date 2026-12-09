import { isRoleKey, type RoleKey } from "@resovia/core";
import { asc, eq, inArray } from "drizzle-orm";
import type { Tx } from "../client";
import { user } from "../schema/auth";
import { memberships, roles } from "../schema/tenancy";

export type StaffMember = { id: string; name: string; role: RoleKey };

/** Active members with one of `roleKeys` who can work at the property. */
export const listStaff = async (
  tx: Tx,
  propertyId: string,
  roleKeys: readonly RoleKey[],
): Promise<StaffMember[]> => {
  const rows = await tx
    .select({
      id: memberships.userId,
      name: user.name,
      role: roles.key,
      propertyIds: memberships.propertyIds,
    })
    .from(memberships)
    .innerJoin(roles, eq(roles.id, memberships.roleId))
    .innerJoin(user, eq(user.id, memberships.userId))
    .where(eq(memberships.status, "active"))
    .orderBy(asc(user.name));
  return rows
    .filter(
      (r) =>
        isRoleKey(r.role) &&
        roleKeys.includes(r.role) &&
        (!r.propertyIds || r.propertyIds.includes(propertyId)),
    )
    .map((r) => ({ id: r.id, name: r.name, role: r.role as RoleKey }));
};

export const HOUSEKEEPER_ROLES: readonly RoleKey[] = ["housekeeping"];
export const MAINTENANCE_ROLES: readonly RoleKey[] = ["maintenance"];

/** Display names for user ids (members or not). */
export const namesOf = async (tx: Tx, ids: (string | null | undefined)[]) => {
  const wanted = [...new Set(ids.filter((x): x is string => Boolean(x)))];
  const map = new Map<string, string>();
  if (wanted.length === 0) return map;
  for (const r of await tx
    .select({ id: user.id, name: user.name })
    .from(user)
    .where(inArray(user.id, wanted))) {
    map.set(r.id, r.name);
  }
  return map;
};
