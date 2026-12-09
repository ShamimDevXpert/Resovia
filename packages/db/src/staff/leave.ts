import { isIsoDate, type IsoDate } from "@resovia/core/rates";
import {
  DEFAULT_LEAVE_TYPES,
  leaveBalance,
  leaveDays,
  type LeaveBalance,
  type LeaveStatus,
} from "@resovia/core/staff";
import { and, asc, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import type { Tx } from "../client";
import { namesOf } from "../housekeeping/staff";
import { attendanceRecords, leaveRequests, leaveTypes } from "../schema/staff";
import { guarded, hrContext, requireFullHr, StaffError, type StaffActor } from "./context";
import { loadPeople } from "./roster";

export type LeaveTypeJson = {
  id: string;
  code: string;
  name: string;
  nameBn: string | null;
  paid: boolean;
  annualDays: number;
  isActive: boolean;
};

export const ensureLeaveTypes = async (tx: Tx, tenantId: string) => {
  await tx
    .insert(leaveTypes)
    .values(DEFAULT_LEAVE_TYPES.map((t, i) => ({ tenantId, ...t, sort: i })))
    .onConflictDoNothing();
};

export const listLeaveTypes = async (tx: Tx, tenantId: string): Promise<LeaveTypeJson[]> => {
  await ensureLeaveTypes(tx, tenantId);
  return (await tx.select().from(leaveTypes).orderBy(asc(leaveTypes.sort))).map((t) => ({
    id: t.id,
    code: t.code,
    name: t.name,
    nameBn: t.nameBn,
    paid: t.paid,
    annualDays: t.annualDays,
    isActive: t.isActive,
  }));
};

export type LeaveRequestJson = {
  id: string;
  staff: { id: string; employeeCode: string; name: string; department: string | null };
  leaveType: { id: string; name: string; nameBn: string | null; paid: boolean };
  startDate: IsoDate;
  endDate: IsoDate;
  days: number;
  reason: string | null;
  status: LeaveStatus;
  requestedBy: { id: string; name: string };
  requestedAt: string;
  decidedBy: { id: string; name: string } | null;
  decidedAt: string | null;
  decisionNote: string | null;
  version: number;
};

export type LeaveOverview = {
  today: IsoDate;
  year: number;
  types: LeaveTypeJson[];
  requests: LeaveRequestJson[];
  counts: Record<LeaveStatus, number>;
  balances: {
    staff: { id: string; employeeCode: string; name: string };
    balances: LeaveBalance[];
  }[];
};

const yearRange = (year: number) => ({ from: `${year}-01-01`, to: `${year}-12-31` });

/** The Leave tab: requests (pending first), counts and this year's balances. */
export const getLeaveOverview = async (
  tx: Tx,
  actor: StaffActor,
  propertyId: string,
  query: { status?: LeaveStatus | "all"; year?: number } = {},
): Promise<LeaveOverview> => {
  const ctx = await hrContext(tx, actor, propertyId);
  requireFullHr(ctx);
  const types = await listLeaveTypes(tx, actor.tenantId);
  const typeById = new Map(types.map((t) => [t.id, t]));
  const people = await loadPeople(tx, actor.tenantId, propertyId, { includeInactive: true });
  const personById = new Map(people.map((p) => [p.id, p]));
  const year = query.year ?? Number(ctx.today.slice(0, 4));
  const { from, to } = yearRange(year);

  const all = await tx
    .select()
    .from(leaveRequests)
    .where(
      and(
        eq(leaveRequests.propertyId, propertyId),
        lte(leaveRequests.startDate, to),
        gte(leaveRequests.endDate, from),
      ),
    )
    .orderBy(desc(leaveRequests.startDate));
  const counts: Record<LeaveStatus, number> = {
    pending: 0,
    approved: 0,
    rejected: 0,
    cancelled: 0,
  };
  for (const r of all) counts[r.status] += 1;

  const status = query.status ?? "all";
  const shown = all
    .filter((r) => (status === "all" ? true : r.status === status))
    .sort((a, b) => Number(b.status === "pending") - Number(a.status === "pending"));
  const names = await namesOf(
    tx,
    shown.flatMap((r) => [r.requestedBy, r.decidedBy]),
  );
  const requests = shown
    .filter((r) => personById.has(r.staffId))
    .map((r): LeaveRequestJson => {
      const p = personById.get(r.staffId)!;
      const t = typeById.get(r.leaveTypeId)!;
      return {
        id: r.id,
        staff: {
          id: p.id,
          employeeCode: p.employeeCode,
          name: p.name,
          department: p.department?.name ?? null,
        },
        leaveType: { id: t.id, name: t.name, nameBn: t.nameBn, paid: t.paid },
        startDate: r.startDate,
        endDate: r.endDate,
        days: r.days,
        reason: r.reason,
        status: r.status,
        requestedBy: { id: r.requestedBy, name: names.get(r.requestedBy) ?? r.requestedBy },
        requestedAt: r.createdAt.toISOString(),
        decidedBy: r.decidedBy
          ? { id: r.decidedBy, name: names.get(r.decidedBy) ?? r.decidedBy }
          : null,
        decidedAt: r.decidedAt?.toISOString() ?? null,
        decisionNote: r.decisionNote,
        version: r.version,
      };
    });

  const active = people.filter((p) => !p.leftOn || p.leftOn >= from);
  const balances = active.map((p) => ({
    staff: { id: p.id, employeeCode: p.employeeCode, name: p.name },
    balances: types
      .filter((t) => t.isActive)
      .map((t) =>
        leaveBalance({
          leaveTypeId: t.id,
          annualDays: t.annualDays,
          paid: t.paid,
          requests: all.filter((r) => r.staffId === p.id),
        }),
      ),
  }));
  return { today: ctx.today, year, types, requests, counts, balances };
};

/**
 * Request leave for someone (HR enters it for staff without a login too).
 * Days exclude the person's weekly off days. Paid leave may not exceed the
 * remaining balance for the year it starts in.
 */
export const requestLeave = async (
  tx: Tx,
  actor: StaffActor,
  propertyId: string,
  input: {
    staffId: string;
    leaveTypeId: string;
    startDate: IsoDate;
    endDate: IsoDate;
    reason?: string | null;
  },
) => {
  const ctx = await hrContext(tx, actor, propertyId);
  requireFullHr(ctx);
  if (!isIsoDate(input.startDate) || !isIsoDate(input.endDate) || input.endDate < input.startDate) {
    throw new StaffError("invalid_request", "Choose a start date on or before the end date.");
  }
  const people = await loadPeople(tx, actor.tenantId, propertyId);
  const person = people.find((p) => p.id === input.staffId);
  if (!person) throw new StaffError("not_found", "No such person.");
  const types = await listLeaveTypes(tx, actor.tenantId);
  const type = types.find((t) => t.id === input.leaveTypeId && t.isActive);
  if (!type) throw new StaffError("invalid_request", "No such leave type.");
  const days = leaveDays(input.startDate, input.endDate, person.weeklyOff);
  if (days === 0) {
    throw new StaffError("invalid_request", "Those dates are all weekly days off.");
  }
  if (type.paid) {
    const { from, to } = yearRange(Number(input.startDate.slice(0, 4)));
    const held = await tx
      .select({
        leaveTypeId: leaveRequests.leaveTypeId,
        status: leaveRequests.status,
        days: leaveRequests.days,
      })
      .from(leaveRequests)
      .where(
        and(
          eq(leaveRequests.staffId, person.id),
          eq(leaveRequests.leaveTypeId, type.id),
          inArray(leaveRequests.status, ["pending", "approved"]),
          gte(leaveRequests.startDate, from),
          lte(leaveRequests.startDate, to),
        ),
      );
    const balance = leaveBalance({
      leaveTypeId: type.id,
      annualDays: type.annualDays,
      paid: true,
      requests: held,
    });
    if ((balance.remaining ?? 0) < days) {
      throw new StaffError(
        "insufficient_balance",
        `Only ${Math.max(0, balance.remaining ?? 0)} day(s) of ${type.name.toLowerCase()} left this year.`,
        balance,
      );
    }
  }
  const [row] = await guarded(() =>
    tx
      .insert(leaveRequests)
      .values({
        tenantId: actor.tenantId,
        propertyId,
        staffId: person.id,
        leaveTypeId: type.id,
        startDate: input.startDate,
        endDate: input.endDate,
        days,
        reason: input.reason?.trim() || null,
        requestedBy: actor.userId,
      })
      .returning(),
  );
  return row!;
};

const loadRequest = async (tx: Tx, propertyId: string, id: string) => {
  const [r] = await tx
    .select()
    .from(leaveRequests)
    .where(and(eq(leaveRequests.id, id), eq(leaveRequests.propertyId, propertyId)))
    .for("update");
  if (!r) throw new StaffError("not_found", "No such leave request.");
  return r;
};

/**
 * Approve or reject a pending request. Approving turns any day already marked
 * absent in the range into leave, so the board and payroll agree.
 */
export const decideLeave = async (
  tx: Tx,
  actor: StaffActor,
  propertyId: string,
  id: string,
  input: { approve: boolean; note?: string | null; expectedVersion?: number },
) => {
  requireFullHr(await hrContext(tx, actor, propertyId));
  const before = await loadRequest(tx, propertyId, id);
  if (input.expectedVersion !== undefined && input.expectedVersion !== before.version) {
    throw new StaffError("stale_version", "This request changed. Reload and try again.");
  }
  if (before.status !== "pending") {
    throw new StaffError("already_decided", "This request was already decided.");
  }
  if (before.requestedBy === actor.userId && !actor.isOwner) {
    throw new StaffError("own_request", "Someone else has to approve a request you entered.");
  }
  const [after] = await tx
    .update(leaveRequests)
    .set({
      status: input.approve ? "approved" : "rejected",
      decidedBy: actor.userId,
      decidedAt: sql`now()`,
      decisionNote: input.note?.trim() || null,
      version: sql`${leaveRequests.version} + 1`,
      updatedAt: sql`now()`,
    })
    .where(eq(leaveRequests.id, id))
    .returning();
  if (input.approve) {
    await tx
      .update(attendanceRecords)
      .set({
        status: "leave",
        checkInAt: null,
        checkOutAt: null,
        lateMinutes: 0,
        source: "leave",
        markedBy: actor.userId,
        version: sql`${attendanceRecords.version} + 1`,
        updatedAt: sql`now()`,
      })
      .where(
        and(
          eq(attendanceRecords.staffId, before.staffId),
          eq(attendanceRecords.status, "absent"),
          gte(attendanceRecords.workDate, before.startDate),
          lte(attendanceRecords.workDate, before.endDate),
        ),
      );
  }
  return { before, after: after! };
};

/** Withdraw a pending request, or cancel approved leave that has not started yet. */
export const cancelLeave = async (
  tx: Tx,
  actor: StaffActor,
  propertyId: string,
  id: string,
  input: { note?: string | null } = {},
) => {
  const ctx = await hrContext(tx, actor, propertyId);
  requireFullHr(ctx);
  const before = await loadRequest(tx, propertyId, id);
  const cancellable =
    before.status === "pending" || (before.status === "approved" && before.startDate > ctx.today);
  if (!cancellable) {
    throw new StaffError(
      "already_decided",
      "Only pending or future approved leave can be cancelled.",
    );
  }
  if (before.status === "approved" && !actor.canApprove) {
    throw new StaffError("role_refused", "Only an approver can cancel approved leave.");
  }
  const [after] = await tx
    .update(leaveRequests)
    .set({
      status: "cancelled",
      decisionNote: input.note?.trim() || before.decisionNote,
      version: sql`${leaveRequests.version} + 1`,
      updatedAt: sql`now()`,
    })
    .where(eq(leaveRequests.id, id))
    .returning();
  return { before, after: after! };
};
