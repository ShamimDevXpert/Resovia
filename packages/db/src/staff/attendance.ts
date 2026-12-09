import { isIsoDate, type IsoDate } from "@resovia/core/rates";
import {
  canMark,
  employedOn,
  isMonth,
  keepsTimes,
  lateMinutes,
  monthRange,
  remarksFor,
  shiftInstants,
  summarizeDay,
  type AttendanceSource,
  type AttendanceStatus,
  type CorrectionStatus,
  type DaySummary,
  type DayState,
  type Remark,
} from "@resovia/core/staff";
import { and, count, desc, eq, sql } from "drizzle-orm";
import type { Tx } from "../client";
import { attendanceCorrections, attendanceRecords } from "../schema/staff";
import { hrContext, StaffError, type HrContext, type StaffActor } from "./context";
import { namesOf } from "../housekeeping/staff";
import {
  datesBetween,
  employedPeople,
  loadPeople,
  loadRoster,
  type ResolvedDay,
  type RosterPerson,
} from "./roster";

export type StaffRef = {
  id: string;
  employeeCode: string;
  name: string;
  department: string | null;
  designation: string | null;
};

const refOf = (p: RosterPerson): StaffRef => ({
  id: p.id,
  employeeCode: p.employeeCode,
  name: p.name,
  department: p.department?.name ?? null,
  designation: p.designation,
});

export type AttendanceRow = {
  staff: StaffRef;
  state: DayState;
  checkIn: string | null;
  checkOut: string | null;
  shift: { id: string; name: string; startTime: string; endTime: string } | null;
  remarks: Remark[];
  leaveType: string | null;
  note: string | null;
  record: { id: string; source: AttendanceSource; version: number } | null;
  /** direct = mark or change now; correction = a past day already marked. */
  edit: "direct" | "correction";
};

export type AttendanceDay = {
  date: IsoDate;
  today: IsoDate;
  timeZone: string;
  mode: HrContext["effectiveMode"];
  summary: DaySummary;
  pendingCorrections: number;
  rows: AttendanceRow[];
};

const rowOf = (p: RosterPerson, d: ResolvedDay, today: IsoDate): AttendanceRow => ({
  staff: refOf(p),
  state: d.state,
  checkIn: d.checkIn,
  checkOut: d.checkOut,
  shift: d.shift
    ? { id: d.shift.id, name: d.shift.name, startTime: d.shift.startTime, endTime: d.shift.endTime }
    : null,
  remarks: remarksFor({
    state: d.state,
    checkInClock: d.checkIn,
    checkOutClock: d.checkOut,
    shift: d.shift,
    approvedLeave: d.leave !== null,
    corrected: d.record?.corrected ?? false,
    correctionPending: d.correctionPending,
    selfCheckIn: d.record?.checkInLocation != null,
    outsideFence:
      d.record?.checkInLocation?.inside === false || d.record?.checkOutLocation?.inside === false,
  }),
  leaveType: d.leave?.typeName ?? null,
  note: d.record?.note ?? null,
  record: d.record ? { id: d.record.id, source: d.record.source, version: d.record.version } : null,
  edit: d.date < today && d.record ? "correction" : "direct",
});

const countPending = async (tx: Tx, propertyId: string) => {
  const [n] = await tx
    .select({ n: count() })
    .from(attendanceCorrections)
    .where(
      and(
        eq(attendanceCorrections.propertyId, propertyId),
        eq(attendanceCorrections.status, "pending"),
      ),
    );
  return n?.n ?? 0;
};

/** The Daily tab: summary strip and one row per person employed that day. */
export const getAttendanceDay = async (
  tx: Tx,
  actor: StaffActor,
  propertyId: string,
  query: { date?: IsoDate; q?: string } = {},
): Promise<AttendanceDay> => {
  const ctx = await hrContext(tx, actor, propertyId);
  const date = query.date ?? ctx.today;
  const roster = await loadRoster(tx, ctx, actor.tenantId, date, date);
  const people = employedPeople(roster.people, date);
  const all = people.map((p) => rowOf(p, roster.day(p, date), ctx.today));
  const q = query.q?.trim().toLowerCase();
  const rows = q
    ? all.filter(
        (r) =>
          r.staff.name.toLowerCase().includes(q) ||
          r.staff.employeeCode.toLowerCase().includes(q) ||
          (r.staff.department?.toLowerCase().includes(q) ?? false),
      )
    : all;
  return {
    date,
    today: ctx.today,
    timeZone: ctx.timeZone,
    mode: ctx.effectiveMode,
    summary: summarizeDay(all.map((r) => r.state)),
    pendingCorrections: await countPending(tx, propertyId),
    rows,
  };
};

export type MarkEntry = {
  staffId: string;
  status: AttendanceStatus;
  checkIn?: string | null;
  checkOut?: string | null;
  note?: string | null;
};

export type MarkResult = {
  marked: { staffId: string; recordId: string; status: AttendanceStatus; version: number }[];
  skipped: { staffId: string; reason: "correction_required" | "future_date" | "not_employed" }[];
};

/** Insert or replace one day's record. Callers have already checked the rules. */
const writeRecord = async (
  tx: Tx,
  actor: StaffActor,
  ctx: HrContext,
  day: ResolvedDay,
  person: RosterPerson,
  entry: MarkEntry,
  source: AttendanceSource,
  corrected = false,
) => {
  const times = keepsTimes(entry.status);
  const checkIn = times ? (entry.checkIn ?? null) : null;
  const checkOut = times ? (entry.checkOut ?? null) : null;
  if (checkOut && !checkIn) {
    throw new StaffError("invalid_request", "Enter a check-in time before the check-out.");
  }
  const { checkInAt, checkOutAt } = shiftInstants(day.date, checkIn, checkOut, ctx.timeZone);
  const values = {
    status: entry.status,
    checkInAt,
    checkOutAt,
    shiftId: day.shift?.id ?? null,
    lateMinutes: times ? lateMinutes(checkIn, day.shift) : 0,
    source,
    note: entry.note === undefined ? (day.record?.note ?? null) : entry.note,
    corrected: corrected || (day.record?.corrected ?? false),
    markedBy: actor.userId,
  };
  const [row] = await tx
    .insert(attendanceRecords)
    .values({
      tenantId: actor.tenantId,
      propertyId: ctx.propertyId,
      staffId: person.id,
      workDate: day.date,
      ...values,
    })
    .onConflictDoUpdate({
      target: [attendanceRecords.tenantId, attendanceRecords.staffId, attendanceRecords.workDate],
      set: {
        ...values,
        version: sql`${attendanceRecords.version} + 1`,
        updatedAt: sql`now()`,
      },
    })
    .returning();
  return row!;
};

/**
 * Mark one or many people for a date. Refusals are returned per person
 * (a past day already marked needs a correction), so a bulk mark never
 * half-fails. A single entry with an expected version checks it.
 */
export const markAttendance = async (
  tx: Tx,
  actor: StaffActor,
  propertyId: string,
  input: {
    date: IsoDate;
    entries: MarkEntry[];
    source?: AttendanceSource;
    expectedVersion?: number;
  },
): Promise<MarkResult> => {
  if (!isIsoDate(input.date)) throw new StaffError("invalid_request", "Use a YYYY-MM-DD date.");
  const ctx = await hrContext(tx, actor, propertyId);
  const people = await loadPeople(tx, actor.tenantId, propertyId);
  const byId = new Map(people.map((p) => [p.id, p]));
  const roster = await loadRoster(tx, ctx, actor.tenantId, input.date, input.date, { people });
  const result: MarkResult = { marked: [], skipped: [] };
  for (const entry of input.entries) {
    const person = byId.get(entry.staffId);
    if (!person)
      throw new StaffError("not_found", "Someone in the list is not on this property's team.");
    if (!employedOn(input.date, person)) {
      result.skipped.push({ staffId: entry.staffId, reason: "not_employed" });
      continue;
    }
    const day = roster.day(person, input.date);
    if (
      input.expectedVersion !== undefined &&
      input.entries.length === 1 &&
      day.record &&
      day.record.version !== input.expectedVersion
    ) {
      throw new StaffError(
        "stale_version",
        "Someone else marked this person. Reload and try again.",
      );
    }
    const decision = canMark({
      date: input.date,
      today: ctx.today,
      hasRecord: day.record !== null,
      status: entry.status,
    });
    if (decision !== "allowed") {
      result.skipped.push({ staffId: entry.staffId, reason: decision });
      continue;
    }
    const row = await writeRecord(tx, actor, ctx, day, person, entry, input.source ?? "manual");
    result.marked.push({
      staffId: person.id,
      recordId: row.id,
      status: row.status,
      version: row.version,
    });
  }
  return result;
};

/** "Mark all not marked": everyone still not marked gets `status` (present by default). */
export const markAllNotMarked = async (
  tx: Tx,
  actor: StaffActor,
  propertyId: string,
  input: { date: IsoDate; status?: AttendanceStatus },
): Promise<MarkResult> => {
  const day = await getAttendanceDay(tx, actor, propertyId, { date: input.date });
  const entries = day.rows
    .filter((r) => r.state === "not_marked")
    .map((r) => ({ staffId: r.staff.id, status: input.status ?? "present" }));
  if (entries.length === 0) return { marked: [], skipped: [] };
  return markAttendance(tx, actor, propertyId, { date: input.date, entries, source: "bulk" });
};

/* ---------- corrections ---------- */

export type CorrectionJson = {
  id: string;
  staff: StaffRef;
  date: IsoDate;
  status: CorrectionStatus;
  before: { status: AttendanceStatus; checkIn: string | null; checkOut: string | null } | null;
  requested: { status: AttendanceStatus; checkIn: string | null; checkOut: string | null };
  reason: string;
  requestedBy: { id: string; name: string };
  requestedAt: string;
  decidedBy: { id: string; name: string } | null;
  decidedAt: string | null;
  decisionNote: string | null;
};

export const listCorrections = async (
  tx: Tx,
  actor: StaffActor,
  propertyId: string,
  query: { status?: CorrectionStatus | "all" } = {},
): Promise<CorrectionJson[]> => {
  const people = await loadPeople(tx, actor.tenantId, propertyId, { includeInactive: true });
  const byId = new Map(people.map((p) => [p.id, p]));
  const status = query.status ?? "pending";
  const rows = await tx
    .select()
    .from(attendanceCorrections)
    .where(
      and(
        eq(attendanceCorrections.propertyId, propertyId),
        status === "all" ? undefined : eq(attendanceCorrections.status, status),
      ),
    )
    .orderBy(desc(attendanceCorrections.requestedAt))
    .limit(200);
  const names = await namesOf(
    tx,
    rows.flatMap((r) => [r.requestedBy, r.decidedBy]),
  );
  return rows
    .filter((r) => byId.has(r.staffId))
    .map((r) => ({
      id: r.id,
      staff: refOf(byId.get(r.staffId)!),
      date: r.workDate,
      status: r.status,
      before: r.before,
      requested: {
        status: r.requestedStatus,
        checkIn: r.requestedCheckIn,
        checkOut: r.requestedCheckOut,
      },
      reason: r.reason,
      requestedBy: { id: r.requestedBy, name: names.get(r.requestedBy) ?? r.requestedBy },
      requestedAt: r.requestedAt.toISOString(),
      decidedBy: r.decidedBy
        ? { id: r.decidedBy, name: names.get(r.decidedBy) ?? r.decidedBy }
        : null,
      decidedAt: r.decidedAt?.toISOString() ?? null,
      decisionNote: r.decisionNote,
    }));
};

/** Ask to change a day's attendance. Needed for a past day that is already marked. */
export const requestCorrection = async (
  tx: Tx,
  actor: StaffActor,
  propertyId: string,
  input: {
    staffId: string;
    date: IsoDate;
    status: AttendanceStatus;
    checkIn?: string | null;
    checkOut?: string | null;
    reason: string;
  },
) => {
  const ctx = await hrContext(tx, actor, propertyId);
  if (input.date > ctx.today) {
    throw new StaffError("future_date", "You cannot correct a day that has not happened yet.");
  }
  const people = await loadPeople(tx, actor.tenantId, propertyId, { includeInactive: true });
  const person = people.find((p) => p.id === input.staffId);
  if (!person) throw new StaffError("not_found", "No such person.");
  const roster = await loadRoster(tx, ctx, actor.tenantId, input.date, input.date, { people });
  const day = roster.day(person, input.date);
  if (day.correctionPending) {
    throw new StaffError("duplicate", "There is already an open correction for this day.");
  }
  const times = keepsTimes(input.status);
  const [row] = await tx
    .insert(attendanceCorrections)
    .values({
      tenantId: actor.tenantId,
      propertyId,
      staffId: person.id,
      workDate: input.date,
      attendanceId: day.record?.id ?? null,
      requestedStatus: input.status,
      requestedCheckIn: times ? (input.checkIn ?? null) : null,
      requestedCheckOut: times ? (input.checkOut ?? null) : null,
      reason: input.reason.trim(),
      before: day.record
        ? { status: day.record.status, checkIn: day.checkIn, checkOut: day.checkOut }
        : null,
      requestedBy: actor.userId,
    })
    .returning();
  return row!;
};

/**
 * Approve or reject a correction. Approving writes the requested values to
 * the day (marked "corrected"). Nobody but the owner approves their own request.
 */
export const decideCorrection = async (
  tx: Tx,
  actor: StaffActor,
  propertyId: string,
  correctionId: string,
  input: { approve: boolean; note?: string | null },
) => {
  const [c] = await tx
    .select()
    .from(attendanceCorrections)
    .where(
      and(
        eq(attendanceCorrections.id, correctionId),
        eq(attendanceCorrections.propertyId, propertyId),
      ),
    )
    .for("update");
  if (!c) throw new StaffError("not_found", "No such correction.");
  if (c.status !== "pending") {
    throw new StaffError("already_decided", "This correction was already decided.");
  }
  if (c.requestedBy === actor.userId && !actor.isOwner) {
    throw new StaffError("own_request", "Someone else has to approve your own request.");
  }
  const ctx = await hrContext(tx, actor, propertyId);
  let recordId: string | null = c.attendanceId;
  if (input.approve) {
    const people = await loadPeople(tx, actor.tenantId, propertyId, { includeInactive: true });
    const person = people.find((p) => p.id === c.staffId);
    if (!person) throw new StaffError("not_found", "No such person.");
    const roster = await loadRoster(tx, ctx, actor.tenantId, c.workDate, c.workDate, { people });
    const row = await writeRecord(
      tx,
      actor,
      ctx,
      roster.day(person, c.workDate),
      person,
      {
        staffId: person.id,
        status: c.requestedStatus,
        checkIn: c.requestedCheckIn,
        checkOut: c.requestedCheckOut,
      },
      "correction",
      true,
    );
    recordId = row.id;
  }
  const [after] = await tx
    .update(attendanceCorrections)
    .set({
      status: input.approve ? "approved" : "rejected",
      decidedBy: actor.userId,
      decidedAt: sql`now()`,
      decisionNote: input.note?.trim() || null,
      attendanceId: recordId,
    })
    .where(eq(attendanceCorrections.id, correctionId))
    .returning();
  return { before: c, after: after! };
};

/* ---------- history ---------- */

export type HistoryTotals = {
  present: number;
  halfDays: number;
  absent: number;
  leave: number;
  off: number;
  notMarked: number;
  lateDays: number;
};

export type AttendanceHistory = {
  month: string;
  dates: IsoDate[];
  today: IsoDate;
  rows: {
    staff: StaffRef;
    /** null = not employed that day or still in the future. */
    days: (DayState | null)[];
    late: number[];
    totals: HistoryTotals;
  }[];
};

/** The History tab: a month grid, one row per person, with totals. */
export const attendanceHistory = async (
  tx: Tx,
  actor: StaffActor,
  propertyId: string,
  month: string,
): Promise<AttendanceHistory> => {
  if (!isMonth(month)) throw new StaffError("invalid_request", "Use a YYYY-MM month.");
  const ctx = await hrContext(tx, actor, propertyId);
  const { from, to } = monthRange(month);
  const roster = await loadRoster(tx, ctx, actor.tenantId, from, to);
  const dates = datesBetween(from, to);
  const rows = roster.people
    .filter((p) => dates.some((d) => employedOn(d, p)))
    .map((p) => {
      const totals: HistoryTotals = {
        present: 0,
        halfDays: 0,
        absent: 0,
        leave: 0,
        off: 0,
        notMarked: 0,
        lateDays: 0,
      };
      const late: number[] = [];
      const days = dates.map((d) => {
        if (d > ctx.today || !employedOn(d, p)) {
          late.push(0);
          return null;
        }
        const r = roster.day(p, d);
        late.push(r.lateMinutes);
        if (r.lateMinutes > 0) totals.lateDays += 1;
        if (r.state === "present") totals.present += 1;
        else if (r.state === "half_day") totals.halfDays += 1;
        else if (r.state === "absent") totals.absent += 1;
        else if (r.state === "leave") totals.leave += 1;
        else if (r.state === "off") totals.off += 1;
        else totals.notMarked += 1;
        return r.state;
      });
      return { staff: refOf(p), days, late, totals };
    });
  return { month, dates, today: ctx.today, rows };
};

/** Pending corrections count, for tab badges. */
export const pendingCorrectionCount = countPending;
