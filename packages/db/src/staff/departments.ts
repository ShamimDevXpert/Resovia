import { asc, count, eq, sql } from "drizzle-orm";
import type { Tx } from "../client";
import { departments, staffProfiles } from "../schema/staff";
import { guarded, StaffError, type StaffActor } from "./context";

export type DepartmentJson = {
  id: string;
  name: string;
  nameBn: string | null;
  sort: number;
  isActive: boolean;
  headcount: number;
  version: number;
};

/** Starter departments for a hotel, added the first time the tab is opened. */
export const DEFAULT_DEPARTMENTS = [
  { name: "Front office", nameBn: "ফ্রন্ট অফিস" },
  { name: "Housekeeping", nameBn: "হাউসকিপিং" },
  { name: "Food & beverage", nameBn: "খাদ্য ও পানীয়" },
  { name: "Kitchen", nameBn: "রান্নাঘর" },
  { name: "Maintenance", nameBn: "রক্ষণাবেক্ষণ" },
  { name: "Administration", nameBn: "প্রশাসন" },
] as const;

export const ensureDepartments = async (tx: Tx, tenantId: string) => {
  const [n] = await tx.select({ n: count() }).from(departments);
  if ((n?.n ?? 0) > 0) return;
  await tx
    .insert(departments)
    .values(DEFAULT_DEPARTMENTS.map((d, i) => ({ tenantId, ...d, sort: i })))
    .onConflictDoNothing();
};

export const listDepartments = async (tx: Tx, tenantId: string): Promise<DepartmentJson[]> => {
  await ensureDepartments(tx, tenantId);
  const heads = new Map(
    (
      await tx
        .select({ id: staffProfiles.departmentId, n: count() })
        .from(staffProfiles)
        .where(eq(staffProfiles.status, "active"))
        .groupBy(staffProfiles.departmentId)
    ).map((r) => [r.id, r.n]),
  );
  const rows = await tx
    .select()
    .from(departments)
    .orderBy(asc(departments.sort), asc(departments.name));
  return rows.map((d) => ({
    id: d.id,
    name: d.name,
    nameBn: d.nameBn,
    sort: d.sort,
    isActive: d.isActive,
    headcount: heads.get(d.id) ?? 0,
    version: d.version,
  }));
};

export const createDepartment = async (
  tx: Tx,
  actor: StaffActor,
  input: { name: string; nameBn?: string | null },
) => {
  const [max] = await tx
    .select({ m: sql<number>`coalesce(max(${departments.sort}), -1)` })
    .from(departments);
  const [row] = await guarded(() =>
    tx
      .insert(departments)
      .values({
        tenantId: actor.tenantId,
        name: input.name.trim(),
        nameBn: input.nameBn?.trim() || null,
        sort: Number(max?.m ?? -1) + 1,
      })
      .returning(),
  );
  return row!;
};

export const updateDepartment = async (
  tx: Tx,
  id: string,
  input: {
    name?: string;
    nameBn?: string | null;
    isActive?: boolean;
    sort?: number;
    expectedVersion?: number;
  },
) => {
  const [before] = await tx.select().from(departments).where(eq(departments.id, id));
  if (!before) throw new StaffError("not_found", "No such department.");
  if (input.expectedVersion !== undefined && input.expectedVersion !== before.version) {
    throw new StaffError("stale_version", "Someone else changed this department.");
  }
  const [after] = await guarded(() =>
    tx
      .update(departments)
      .set({
        ...(input.name !== undefined && { name: input.name.trim() }),
        ...(input.nameBn !== undefined && { nameBn: input.nameBn?.trim() || null }),
        ...(input.isActive !== undefined && { isActive: input.isActive }),
        ...(input.sort !== undefined && { sort: input.sort }),
        version: sql`${departments.version} + 1`,
        updatedAt: sql`now()`,
      })
      .where(eq(departments.id, id))
      .returning(),
  );
  return { before, after: after! };
};
