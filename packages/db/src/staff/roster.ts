import { isRoleKey, type RoleKey } from "@resovia/core";
import { addDays, eachDate, type IsoDate } from "@resovia/core/rates";
import {
  dayState,
  employedOn,
  lateMinutes,
  localDateTime,
  plannedDay,
  type DayState,
  type SalaryBasis,
  type ShiftLike,
} from "@resovia/core/staff";
import { and, asc, eq, gte, inArray, lte } from "drizzle-orm";
import type { Tx } from "../client";
import { user } from "../schema/auth";
import {
  attendanceCorrections,
  attendanceRecords,
  departments,
  leaveRequests,
  leaveTypes,
  shiftSchedule,
  shifts,
  staffProfiles,
} from "../schema/staff";
import { memberships, roles } from "../schema/tenancy";
import type { HrContext } from "./context";
import { atProperty, ensureStaffProfiles } from "./people";

export type RosterPerson = {
  id: string;
  employeeCode: string;
  name: string;
  userId: string | null;
  role: RoleKey | null;
  department: { id: string; name: string } | null;
  designation: string | null;
  joinedOn: IsoDate | null;
  leftOn: IsoDate | null;
  defaultShiftId: string | null;
  weeklyOff: number[];
  salaryBasis: SalaryBasis;
  basePaisa: number;
};

export type ShiftJson = ShiftLike & {
  name: string;
  color: string;
  isActive: boolean;
  version: number;
};

type RecordRow = typeof attendanceRecords.$inferSelect;
type ApprovedLeave = {
  id: string;
  staffId: string;
  startDate: IsoDate;
  endDate: IsoDate;
  paid: boolean;
  typeName: string;
};

export type ResolvedDay = {
  date: IsoDate;
  state: DayState;
  record: RecordRow | null;
  shift: ShiftJson | null;
  leave: ApprovedLeave | null;
  /** For payroll: a leave day is paid unless an unpaid leave type covers it. */
  paidLeave: boolean;
  checkIn: string | null;
  checkOut: string | null;
  lateMinutes: number;
  correctionPending: boolean;
};

export type Roster = {
  ctx: HrContext;
  people: RosterPerson[];
  shifts: Map<string, ShiftJson>;
  day: (person: RosterPerson, date: IsoDate) => ResolvedDay;
};

const key = (staffId: string, date: IsoDate) => `${staffId}|${date}`;

/** Active profiles at the property, with their login role. */
export const loadPeople = async (
  tx: Tx,
  tenantId: string,
  propertyId: string,
  opts: { includeInactive?: boolean } = {},
): Promise<RosterPerson[]> => {
  await ensureStaffProfiles(tx, tenantId);
  const rows = await tx
    .select({
      p: staffProfiles,
      userName: user.name,
      role: roles.key,
      departmentName: departments.name,
    })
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
    .leftJoin(departments, eq(departments.id, staffProfiles.departmentId))
    .where(
      and(
        atProperty(propertyId),
        opts.includeInactive ? undefined : eq(staffProfiles.status, "active"),
      ),
    )
    .orderBy(asc(staffProfiles.employeeCode));
  return rows.map((r) => ({
    id: r.p.id,
    employeeCode: r.p.employeeCode,
    name: r.userName ?? r.p.fullName,
    userId: r.p.userId,
    role: r.role && isRoleKey(r.role) ? r.role : null,
    department:
      r.p.departmentId && r.departmentName
        ? { id: r.p.departmentId, name: r.departmentName }
        : null,
    designation: r.p.designation,
    joinedOn: r.p.joinedOn,
    leftOn: r.p.leftOn,
    defaultShiftId: r.p.defaultShiftId,
    weeklyOff: r.p.weeklyOff,
    salaryBasis: r.p.salaryBasis,
    basePaisa: r.p.baseSalaryPaisa,
  }));
};

export const loadShifts = async (tx: Tx, propertyId: string): Promise<ShiftJson[]> =>
  (
    await tx
      .select()
      .from(shifts)
      .where(eq(shifts.propertyId, propertyId))
      .orderBy(asc(shifts.startTime), asc(shifts.name))
  ).map((s) => ({
    id: s.id,
    name: s.name,
    startTime: s.startTime,
    endTime: s.endTime,
    graceMinutes: s.graceMinutes,
    color: s.color,
    isActive: s.isActive,
    version: s.version,
  }));

/**
 * Everything needed to show [from, to] (inclusive) for the property's people:
 * attendance records, the schedule, approved leave and pending corrections.
 * In Easy mode shifts and the schedule are ignored; weekly off days still apply.
 */
export const loadRoster = async (
  tx: Tx,
  ctx: HrContext,
  tenantId: string,
  from: IsoDate,
  to: IsoDate,
  opts: { people?: RosterPerson[] } = {},
): Promise<Roster> => {
  const people = opts.people ?? (await loadPeople(tx, tenantId, ctx.propertyId));
  const ids = people.map((p) => p.id);
  const full = ctx.effectiveMode === "full";
  const shiftList = full ? await loadShifts(tx, ctx.propertyId) : [];
  const shiftMap = new Map(shiftList.map((s) => [s.id, s]));

  const records = new Map<string, RecordRow>();
  const schedule = new Map<string, { shiftId: string | null; isOff: boolean }>();
  const pending = new Set<string>();
  const leave: ApprovedLeave[] = [];
  if (ids.length > 0) {
    for (const r of await tx
      .select()
      .from(attendanceRecords)
      .where(
        and(
          inArray(attendanceRecords.staffId, ids),
          gte(attendanceRecords.workDate, from),
          lte(attendanceRecords.workDate, to),
        ),
      )) {
      records.set(key(r.staffId, r.workDate), r);
    }
    if (full) {
      for (const r of await tx
        .select()
        .from(shiftSchedule)
        .where(
          and(
            eq(shiftSchedule.propertyId, ctx.propertyId),
            inArray(shiftSchedule.staffId, ids),
            gte(shiftSchedule.workDate, from),
            lte(shiftSchedule.workDate, to),
          ),
        )) {
        schedule.set(key(r.staffId, r.workDate), { shiftId: r.shiftId, isOff: r.isOff });
      }
    }
    for (const r of await tx
      .select({ staffId: attendanceCorrections.staffId, date: attendanceCorrections.workDate })
      .from(attendanceCorrections)
      .where(
        and(
          eq(attendanceCorrections.status, "pending"),
          inArray(attendanceCorrections.staffId, ids),
          gte(attendanceCorrections.workDate, from),
          lte(attendanceCorrections.workDate, to),
        ),
      )) {
      pending.add(key(r.staffId, r.date));
    }
    for (const r of await tx
      .select({
        id: leaveRequests.id,
        staffId: leaveRequests.staffId,
        startDate: leaveRequests.startDate,
        endDate: leaveRequests.endDate,
        paid: leaveTypes.paid,
        typeName: leaveTypes.name,
      })
      .from(leaveRequests)
      .innerJoin(leaveTypes, eq(leaveTypes.id, leaveRequests.leaveTypeId))
      .where(
        and(
          eq(leaveRequests.status, "approved"),
          inArray(leaveRequests.staffId, ids),
          lte(leaveRequests.startDate, to),
          gte(leaveRequests.endDate, from),
        ),
      )) {
      leave.push(r);
    }
  }

  const day = (person: RosterPerson, date: IsoDate): ResolvedDay => {
    const record = records.get(key(person.id, date)) ?? null;
    const planned = plannedDay(
      date,
      { defaultShiftId: full ? person.defaultShiftId : null, weeklyOff: person.weeklyOff },
      schedule.get(key(person.id, date)) ?? null,
    );
    const onLeave =
      leave.find((l) => l.staffId === person.id && l.startDate <= date && l.endDate >= date) ??
      null;
    const shiftId = record?.shiftId ?? planned.shiftId;
    const shift = shiftId ? (shiftMap.get(shiftId) ?? null) : null;
    const state = dayState({
      recordStatus: record?.status ?? null,
      approvedLeave: onLeave !== null,
      plannedOff: planned.off,
    });
    const checkIn = record?.checkInAt ? localDateTime(ctx.timeZone, record.checkInAt).clock : null;
    const checkOut = record?.checkOutAt
      ? localDateTime(ctx.timeZone, record.checkOutAt).clock
      : null;
    return {
      date,
      state,
      record,
      shift,
      leave: onLeave,
      paidLeave: state === "leave" ? (onLeave ? onLeave.paid : true) : false,
      checkIn,
      checkOut,
      lateMinutes:
        state === "present" || state === "half_day"
          ? (record?.lateMinutes ?? lateMinutes(checkIn, shift))
          : 0,
      correctionPending: pending.has(key(person.id, date)),
    };
  };

  return { ctx, people, shifts: shiftMap, day };
};

/** People employed on a date. */
export const employedPeople = (people: RosterPerson[], date: IsoDate) =>
  people.filter((p) => employedOn(date, p));

/** Every date in [from, to], inclusive. */
export const datesBetween = (from: IsoDate, to: IsoDate): IsoDate[] =>
  eachDate(from, addDays(to, 1));
