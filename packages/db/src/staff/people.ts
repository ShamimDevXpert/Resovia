import { isRoleKey, ROLE_KEYS, ROLE_LABELS, ROLE_PERMISSIONS, type RoleKey } from "@resovia/core";
import {
  nextEmployeeCode,
  type EmploymentType,
  type SalaryBasis,
  type StaffStatus,
} from "@resovia/core/staff";
import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { Tx } from "../client";
import { user } from "../schema/auth";
import { departments, shifts, staffProfiles } from "../schema/staff";
import { memberships, roles } from "../schema/tenancy";
import { guarded, StaffError, type StaffActor } from "./context";

export type PersonJson = {
  id: string;
  employeeCode: string;
  name: string;
  phone: string | null;
  email: string | null;
  department: { id: string; name: string } | null;
  designation: string | null;
  propertyId: string | null;
  employmentType: EmploymentType;
  joinedOn: string | null;
  leftOn: string | null;
  status: StaffStatus;
  /** Linked login, if any. */
  userId: string | null;
  role: RoleKey | null;
  membershipStatus: string | null;
  defaultShiftId: string | null;
  weeklyOff: number[];
  /** Only for staff:payroll. */
  salary: { basis: SalaryBasis; basePaisa: number } | null;
  notes: string | null;
  version: number;
};

const lockCodes = (tx: Tx, tenantId: string) =>
  tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`staff_code:${tenantId}`}, 0))`);

const usedCodes = async (tx: Tx) =>
  (await tx.select({ code: staffProfiles.employeeCode }).from(staffProfiles)).map((r) => r.code);

/**
 * Every active member gets a staff profile (an employee code, Friday off) the
 * first time Team & HR is opened, so People builds on the existing users,
 * roles and invites instead of a second list. Idempotent.
 */
export const ensureStaffProfiles = async (tx: Tx, tenantId: string): Promise<number> => {
  const missing = await tx
    .select({
      userId: memberships.userId,
      name: user.name,
      phone: user.phoneNumber,
      propertyIds: memberships.propertyIds,
      createdAt: memberships.createdAt,
    })
    .from(memberships)
    .innerJoin(user, eq(user.id, memberships.userId))
    .leftJoin(
      staffProfiles,
      and(eq(staffProfiles.userId, memberships.userId), eq(staffProfiles.tenantId, tenantId)),
    )
    .where(and(eq(memberships.tenantId, tenantId), isNull(staffProfiles.id)))
    .orderBy(asc(memberships.createdAt));
  if (missing.length === 0) return 0;
  await lockCodes(tx, tenantId);
  const codes = await usedCodes(tx);
  let added = 0;
  for (const m of missing) {
    const code = nextEmployeeCode(codes);
    const inserted = await tx
      .insert(staffProfiles)
      .values({
        tenantId,
        userId: m.userId,
        employeeCode: code,
        fullName: m.name,
        phone: m.phone,
        propertyId: m.propertyIds?.length === 1 ? m.propertyIds[0]! : null,
        joinedOn: m.createdAt.toISOString().slice(0, 10),
      })
      .onConflictDoNothing()
      .returning({ id: staffProfiles.id });
    if (inserted.length > 0) {
      codes.push(code);
      added += 1;
    }
  }
  return added;
};

const personSelect = {
  p: staffProfiles,
  userName: user.name,
  email: user.email,
  role: roles.key,
  membershipStatus: memberships.status,
  departmentName: departments.name,
};

const peopleQuery = (tx: Tx) =>
  tx
    .select(personSelect)
    .from(staffProfiles)
    .leftJoin(user, eq(user.id, staffProfiles.userId))
    .leftJoin(
      memberships,
      and(
        eq(memberships.userId, staffProfiles.userId),
        eq(memberships.tenantId, staffProfiles.tenantId),
      ),
    )
    .leftJoin(roles, eq(roles.id, memberships.roleId))
    .leftJoin(departments, eq(departments.id, staffProfiles.departmentId));

type PersonRow = Awaited<ReturnType<ReturnType<typeof peopleQuery>["execute"]>>[number];

const toPerson = (r: PersonRow, showSalary: boolean): PersonJson => ({
  id: r.p.id,
  employeeCode: r.p.employeeCode,
  name: r.userName ?? r.p.fullName,
  phone: r.p.phone,
  email: r.email ?? null,
  department:
    r.p.departmentId && r.departmentName ? { id: r.p.departmentId, name: r.departmentName } : null,
  designation: r.p.designation,
  propertyId: r.p.propertyId,
  employmentType: r.p.employmentType,
  joinedOn: r.p.joinedOn,
  leftOn: r.p.leftOn,
  status: r.p.status,
  userId: r.p.userId,
  role: r.role && isRoleKey(r.role) ? r.role : null,
  membershipStatus: r.membershipStatus ?? null,
  defaultShiftId: r.p.defaultShiftId,
  weeklyOff: r.p.weeklyOff,
  salary: showSalary ? { basis: r.p.salaryBasis, basePaisa: r.p.baseSalaryPaisa } : null,
  notes: r.p.notes,
  version: r.p.version,
});

/** People who work at `propertyId` (or at every property). */
export const atProperty = (propertyId: string) =>
  or(isNull(staffProfiles.propertyId), eq(staffProfiles.propertyId, propertyId));

export const listPeople = async (
  tx: Tx,
  actor: StaffActor,
  propertyId: string,
  query: { q?: string; status?: StaffStatus | "all"; departmentId?: string } = {},
): Promise<PersonJson[]> => {
  await ensureStaffProfiles(tx, actor.tenantId);
  const rows = await peopleQuery(tx)
    .where(
      and(
        atProperty(propertyId),
        query.status && query.status !== "all"
          ? eq(staffProfiles.status, query.status)
          : query.status === "all"
            ? undefined
            : eq(staffProfiles.status, "active"),
        query.departmentId ? eq(staffProfiles.departmentId, query.departmentId) : undefined,
      ),
    )
    .orderBy(asc(staffProfiles.employeeCode));
  const q = query.q?.trim().toLowerCase();
  return rows
    .map((r) => toPerson(r, actor.canPayroll))
    .filter(
      (p) =>
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.employeeCode.toLowerCase().includes(q) ||
        (p.department?.name.toLowerCase().includes(q) ?? false) ||
        (p.designation?.toLowerCase().includes(q) ?? false) ||
        (p.phone?.includes(q) ?? false),
    );
};

export const getPerson = async (
  tx: Tx,
  actor: StaffActor,
  staffId: string,
): Promise<PersonJson> => {
  const [row] = await peopleQuery(tx).where(eq(staffProfiles.id, staffId));
  if (!row) throw new StaffError("not_found", "No such person.");
  return toPerson(row, actor.canPayroll);
};

export type PersonInput = {
  name?: string;
  phone?: string | null;
  departmentId?: string | null;
  designation?: string | null;
  propertyId?: string | null;
  employmentType?: EmploymentType;
  joinedOn?: string | null;
  leftOn?: string | null;
  status?: StaffStatus;
  defaultShiftId?: string | null;
  weeklyOff?: number[];
  salary?: { basis: SalaryBasis; basePaisa: number } | null;
  notes?: string | null;
};

const checkRefs = async (tx: Tx, input: PersonInput) => {
  if (input.departmentId) {
    const [d] = await tx
      .select({ id: departments.id })
      .from(departments)
      .where(eq(departments.id, input.departmentId));
    if (!d) throw new StaffError("invalid_request", "No such department.");
  }
  if (input.defaultShiftId) {
    const [s] = await tx
      .select({ id: shifts.id })
      .from(shifts)
      .where(eq(shifts.id, input.defaultShiftId));
    if (!s) throw new StaffError("invalid_request", "No such shift.");
  }
};

const salaryFields = (actor: StaffActor, input: PersonInput) => {
  if (input.salary === undefined) return {};
  if (!actor.canPayroll) {
    throw new StaffError("role_refused", "Only payroll staff can set salaries.");
  }
  return input.salary
    ? { salaryBasis: input.salary.basis, baseSalaryPaisa: input.salary.basePaisa }
    : { baseSalaryPaisa: 0 };
};

/** Add someone without a login (cleaner, gardener, guard). Invite them later to give a login. */
export const createPerson = async (
  tx: Tx,
  actor: StaffActor,
  input: PersonInput & { name: string },
): Promise<PersonJson> => {
  await checkRefs(tx, input);
  await lockCodes(tx, actor.tenantId);
  const code = nextEmployeeCode(await usedCodes(tx));
  const [row] = await guarded(() =>
    tx
      .insert(staffProfiles)
      .values({
        tenantId: actor.tenantId,
        employeeCode: code,
        fullName: input.name.trim(),
        phone: input.phone ?? null,
        departmentId: input.departmentId ?? null,
        designation: input.designation ?? null,
        propertyId: input.propertyId ?? null,
        employmentType: input.employmentType ?? "full_time",
        joinedOn: input.joinedOn ?? null,
        leftOn: input.leftOn ?? null,
        status: input.status ?? "active",
        defaultShiftId: input.defaultShiftId ?? null,
        weeklyOff: input.weeklyOff ?? [5],
        notes: input.notes ?? null,
        ...salaryFields(actor, input),
      })
      .returning(),
  );
  return getPerson(tx, actor, row!.id);
};

export const updatePerson = async (
  tx: Tx,
  actor: StaffActor,
  staffId: string,
  input: PersonInput & { expectedVersion?: number },
): Promise<{ before: PersonJson; after: PersonJson }> => {
  const before = await getPerson(tx, actor, staffId);
  if (input.expectedVersion !== undefined && input.expectedVersion !== before.version) {
    throw new StaffError(
      "stale_version",
      "Someone else changed this person. Reload and try again.",
    );
  }
  await checkRefs(tx, input);
  const set: Partial<typeof staffProfiles.$inferInsert> = {
    ...(input.name !== undefined && { fullName: input.name.trim() }),
    ...(input.phone !== undefined && { phone: input.phone }),
    ...(input.departmentId !== undefined && { departmentId: input.departmentId }),
    ...(input.designation !== undefined && { designation: input.designation }),
    ...(input.propertyId !== undefined && { propertyId: input.propertyId }),
    ...(input.employmentType !== undefined && { employmentType: input.employmentType }),
    ...(input.joinedOn !== undefined && { joinedOn: input.joinedOn }),
    ...(input.leftOn !== undefined && { leftOn: input.leftOn }),
    ...(input.status !== undefined && { status: input.status }),
    ...(input.defaultShiftId !== undefined && { defaultShiftId: input.defaultShiftId }),
    ...(input.weeklyOff !== undefined && { weeklyOff: [...new Set(input.weeklyOff)].sort() }),
    ...(input.notes !== undefined && { notes: input.notes }),
    ...salaryFields(actor, input),
  };
  await guarded(() =>
    tx
      .update(staffProfiles)
      .set({ ...set, version: sql`${staffProfiles.version} + 1`, updatedAt: sql`now()` })
      .where(eq(staffProfiles.id, staffId)),
  );
  return { before, after: await getPerson(tx, actor, staffId) };
};

/**
 * Change a member's login role. Nobody changes their own role; only the owner
 * can give or take away the owner role.
 */
export const changeRole = async (
  tx: Tx,
  actor: StaffActor,
  staffId: string,
  roleKey: RoleKey,
): Promise<{ before: RoleKey | null; after: RoleKey }> => {
  const person = await getPerson(tx, actor, staffId);
  if (!person.userId || !person.role) {
    throw new StaffError("invalid_request", "This person has no login. Invite them first.");
  }
  if (person.userId === actor.userId) {
    throw new StaffError("role_refused", "You cannot change your own role.");
  }
  if ((roleKey === "owner" || person.role === "owner") && !actor.isOwner) {
    throw new StaffError("role_refused", "Only the owner can give or remove the owner role.");
  }
  const [role] = await tx
    .select({ id: roles.id })
    .from(roles)
    .where(
      and(eq(roles.key, roleKey), or(isNull(roles.tenantId), eq(roles.tenantId, actor.tenantId))),
    );
  if (!role) throw new StaffError("invalid_request", "No such role.");
  await tx
    .update(memberships)
    .set({ roleId: role.id, updatedAt: sql`now()` })
    .where(and(eq(memberships.userId, person.userId), eq(memberships.tenantId, actor.tenantId)));
  return { before: person.role, after: roleKey };
};

export type RoleJson = {
  key: RoleKey;
  name: { en: string; bn: string };
  permissions: string[];
  members: { id: string; name: string; employeeCode: string }[];
};

/** System roles with who holds each, for the Roles tab. */
export const listRolesWithMembers = async (tx: Tx, tenantId: string): Promise<RoleJson[]> => {
  await ensureStaffProfiles(tx, tenantId);
  const rows = await tx
    .select({
      role: roles.key,
      id: staffProfiles.id,
      name: user.name,
      code: staffProfiles.employeeCode,
    })
    .from(memberships)
    .innerJoin(roles, eq(roles.id, memberships.roleId))
    .innerJoin(user, eq(user.id, memberships.userId))
    .innerJoin(
      staffProfiles,
      and(eq(staffProfiles.userId, memberships.userId), eq(staffProfiles.tenantId, tenantId)),
    )
    .where(
      and(eq(memberships.tenantId, tenantId), inArray(memberships.status, ["active", "invited"])),
    )
    .orderBy(asc(user.name));
  return ROLE_KEYS.map((key) => ({
    key,
    name: ROLE_LABELS[key],
    permissions: [...ROLE_PERMISSIONS[key]],
    members: rows
      .filter((r) => r.role === key)
      .map((r) => ({ id: r.id, name: r.name, employeeCode: r.code })),
  }));
};
