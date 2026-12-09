import { addDays, isIsoDate, type IsoDate } from "@resovia/core/rates";
import { isClock, weekDates, weekStartOf } from "@resovia/core/staff";
import { and, eq, gte, inArray, lte, sql } from "drizzle-orm";
import type { Tx } from "../client";
import { shiftSchedule, shifts } from "../schema/staff";
import { guarded, hrContext, requireFullHr, StaffError, type StaffActor } from "./context";
import { employedPeople, loadPeople, loadRoster, loadShifts, type ShiftJson } from "./roster";

export type ShiftInput = {
  name: string;
  startTime: string;
  endTime: string;
  graceMinutes?: number;
  color?: string;
  isActive?: boolean;
};

const checkTimes = (input: Partial<ShiftInput>) => {
  for (const t of [input.startTime, input.endTime]) {
    if (t !== undefined && !isClock(t)) {
      throw new StaffError("invalid_request", "Use HH:MM times (24-hour).");
    }
  }
};

export const listShifts = async (tx: Tx, actor: StaffActor, propertyId: string) => {
  const ctx = await hrContext(tx, actor, propertyId);
  requireFullHr(ctx);
  return loadShifts(tx, propertyId);
};

/** Morning, evening and night shifts for a new Full HR property. */
export const DEFAULT_SHIFTS: ShiftInput[] = [
  { name: "Morning", startTime: "08:00", endTime: "16:00", color: "info" },
  { name: "Evening", startTime: "16:00", endTime: "00:00", color: "accent" },
  { name: "Night", startTime: "00:00", endTime: "08:00", color: "neutral" },
];

export const ensureShifts = async (tx: Tx, tenantId: string, propertyId: string) => {
  const existing = await tx
    .select({ id: shifts.id })
    .from(shifts)
    .where(eq(shifts.propertyId, propertyId))
    .limit(1);
  if (existing.length > 0) return;
  await tx
    .insert(shifts)
    .values(DEFAULT_SHIFTS.map((s) => ({ tenantId, propertyId, ...s })))
    .onConflictDoNothing();
};

export const createShift = async (
  tx: Tx,
  actor: StaffActor,
  propertyId: string,
  input: ShiftInput,
) => {
  requireFullHr(await hrContext(tx, actor, propertyId));
  checkTimes(input);
  const [row] = await guarded(() =>
    tx
      .insert(shifts)
      .values({
        tenantId: actor.tenantId,
        propertyId,
        name: input.name.trim(),
        startTime: input.startTime,
        endTime: input.endTime,
        graceMinutes: input.graceMinutes ?? 10,
        color: input.color ?? "info",
        isActive: input.isActive ?? true,
      })
      .returning(),
  );
  return row!;
};

export const updateShift = async (
  tx: Tx,
  actor: StaffActor,
  propertyId: string,
  shiftId: string,
  input: Partial<ShiftInput> & { expectedVersion?: number },
) => {
  requireFullHr(await hrContext(tx, actor, propertyId));
  checkTimes(input);
  const [before] = await tx
    .select()
    .from(shifts)
    .where(and(eq(shifts.id, shiftId), eq(shifts.propertyId, propertyId)));
  if (!before) throw new StaffError("not_found", "No such shift.");
  if (input.expectedVersion !== undefined && input.expectedVersion !== before.version) {
    throw new StaffError("stale_version", "Someone else changed this shift.");
  }
  const [after] = await guarded(() =>
    tx
      .update(shifts)
      .set({
        ...(input.name !== undefined && { name: input.name.trim() }),
        ...(input.startTime !== undefined && { startTime: input.startTime }),
        ...(input.endTime !== undefined && { endTime: input.endTime }),
        ...(input.graceMinutes !== undefined && { graceMinutes: input.graceMinutes }),
        ...(input.color !== undefined && { color: input.color }),
        ...(input.isActive !== undefined && { isActive: input.isActive }),
        version: sql`${shifts.version} + 1`,
        updatedAt: sql`now()`,
      })
      .where(eq(shifts.id, shiftId))
      .returning(),
  );
  return { before, after: after! };
};

export type ScheduleCell = {
  date: IsoDate;
  shiftId: string | null;
  off: boolean;
  /** True when a schedule row sets this day; false = default shift / weekly off. */
  explicit: boolean;
  /** Approved leave covers the day. */
  leave: boolean;
};

export type WeekSchedule = {
  weekStart: IsoDate;
  dates: IsoDate[];
  today: IsoDate;
  shifts: ShiftJson[];
  rows: {
    staff: { id: string; employeeCode: string; name: string; department: string | null };
    defaultShiftId: string | null;
    cells: (ScheduleCell | null)[];
    /** Planned working hours in the week. */
    minutes: number;
  }[];
  /** Per date, people planned on each shift. */
  coverage: Record<string, Record<string, number>>;
};

const shiftMinutes = (s: ShiftJson) => {
  const [sh, sm] = s.startTime.split(":").map(Number);
  const [eh, em] = s.endTime.split(":").map(Number);
  const len = eh! * 60 + em! - (sh! * 60 + sm!);
  return len <= 0 ? len + 1440 : len;
};

/** The Schedule tab: a Saturday-to-Friday week, one row per person. */
export const getWeekSchedule = async (
  tx: Tx,
  actor: StaffActor,
  propertyId: string,
  week?: IsoDate,
): Promise<WeekSchedule> => {
  const ctx = await hrContext(tx, actor, propertyId);
  requireFullHr(ctx);
  await ensureShifts(tx, actor.tenantId, propertyId);
  const start = weekStartOf(week && isIsoDate(week) ? week : ctx.today);
  const dates = weekDates(start);
  const roster = await loadRoster(tx, ctx, actor.tenantId, start, dates[6]!);
  const explicit = new Set(
    (
      await tx
        .select({ staffId: shiftSchedule.staffId, date: shiftSchedule.workDate })
        .from(shiftSchedule)
        .where(
          and(
            eq(shiftSchedule.propertyId, propertyId),
            gte(shiftSchedule.workDate, start),
            lte(shiftSchedule.workDate, dates[6]!),
          ),
        )
    ).map((r) => `${r.staffId}|${r.date}`),
  );
  const coverage: WeekSchedule["coverage"] = Object.fromEntries(dates.map((d) => [d, {}]));
  const people = roster.people.filter((p) => dates.some((d) => employedPeople([p], d).length));
  const rows = people.map((p) => {
    let minutes = 0;
    const cells = dates.map((d): ScheduleCell | null => {
      if (employedPeople([p], d).length === 0) return null;
      const day = roster.day(p, d);
      const off = day.state === "off" && !day.record;
      const leave = day.leave !== null;
      const shiftId = off ? null : (day.shift?.id ?? null);
      if (shiftId && !leave) {
        const s = roster.shifts.get(shiftId);
        if (s) minutes += shiftMinutes(s);
        coverage[d]![shiftId] = (coverage[d]![shiftId] ?? 0) + 1;
      }
      return { date: d, shiftId, off, explicit: explicit.has(`${p.id}|${d}`), leave };
    });
    return {
      staff: {
        id: p.id,
        employeeCode: p.employeeCode,
        name: p.name,
        department: p.department?.name ?? null,
      },
      defaultShiftId: p.defaultShiftId,
      cells,
      minutes,
    };
  });
  return {
    weekStart: start,
    dates,
    today: ctx.today,
    shifts: [...roster.shifts.values()],
    rows,
    coverage,
  };
};

export type ScheduleEntry = {
  staffId: string;
  date: IsoDate;
  /** "default" clears the cell back to the default shift and weekly off. */
  value: { kind: "shift"; shiftId: string } | { kind: "off" } | { kind: "default" };
};

/** Set schedule cells. Past days cannot be changed. */
export const setSchedule = async (
  tx: Tx,
  actor: StaffActor,
  propertyId: string,
  entries: ScheduleEntry[],
) => {
  const ctx = await hrContext(tx, actor, propertyId);
  requireFullHr(ctx);
  const people = new Set((await loadPeople(tx, actor.tenantId, propertyId)).map((p) => p.id));
  const shiftIds = new Set((await loadShifts(tx, propertyId)).map((s) => s.id));
  let changed = 0;
  for (const e of entries) {
    if (!isIsoDate(e.date)) throw new StaffError("invalid_request", "Use YYYY-MM-DD dates.");
    if (e.date < ctx.today) {
      throw new StaffError("invalid_request", "Past days in the schedule cannot be changed.");
    }
    if (!people.has(e.staffId)) throw new StaffError("not_found", "No such person.");
    if (e.value.kind === "default") {
      await tx
        .delete(shiftSchedule)
        .where(and(eq(shiftSchedule.staffId, e.staffId), eq(shiftSchedule.workDate, e.date)));
    } else {
      if (e.value.kind === "shift" && !shiftIds.has(e.value.shiftId)) {
        throw new StaffError("invalid_request", "No such shift.");
      }
      const values = {
        shiftId: e.value.kind === "shift" ? e.value.shiftId : null,
        isOff: e.value.kind === "off",
        updatedBy: actor.userId,
      };
      await tx
        .insert(shiftSchedule)
        .values({
          tenantId: actor.tenantId,
          propertyId,
          staffId: e.staffId,
          workDate: e.date,
          ...values,
        })
        .onConflictDoUpdate({
          target: [shiftSchedule.tenantId, shiftSchedule.staffId, shiftSchedule.workDate],
          set: { ...values, updatedAt: sql`now()` },
        });
    }
    changed += 1;
  }
  return { changed };
};

/**
 * Copy one week's explicit schedule rows onto the next week, skipping days
 * that already have a row and days in the past.
 */
export const copyWeek = async (
  tx: Tx,
  actor: StaffActor,
  propertyId: string,
  fromWeek: IsoDate,
) => {
  const ctx = await hrContext(tx, actor, propertyId);
  requireFullHr(ctx);
  const start = weekStartOf(fromWeek);
  const dates = weekDates(start);
  const rows = await tx
    .select()
    .from(shiftSchedule)
    .where(and(eq(shiftSchedule.propertyId, propertyId), inArray(shiftSchedule.workDate, dates)));
  let copied = 0;
  for (const r of rows) {
    const target = addDays(r.workDate, 7);
    if (target < ctx.today) continue;
    const inserted = await tx
      .insert(shiftSchedule)
      .values({
        tenantId: actor.tenantId,
        propertyId,
        staffId: r.staffId,
        workDate: target,
        shiftId: r.shiftId,
        isOff: r.isOff,
        updatedBy: actor.userId,
      })
      .onConflictDoNothing()
      .returning({ id: shiftSchedule.id });
    copied += inserted.length;
  }
  return { copied, weekStart: addDays(start, 7) };
};
