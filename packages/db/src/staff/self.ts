import {
  checkFence,
  DEFAULT_FENCE_RADIUS_M,
  isGeoPoint,
  judgeClientTime,
  type Fence,
  type FixedPoint,
  type OutsideFenceRule,
} from "@resovia/core/mobile";
import type { IsoDate } from "@resovia/core/rates";
import { addDays } from "@resovia/core/rates";
import {
  lateMinutes,
  localDateTime,
  remarksFor,
  type DayState,
  type Remark,
} from "@resovia/core/staff";
import { and, desc, eq, gte, isNotNull, isNull, lt, sql } from "drizzle-orm";
import type { Tx } from "../client";
import { attendanceRecords, hrSettings, type AttendanceLocation } from "../schema/staff";
import { hrContext, StaffError, type StaffActor } from "./context";
import { loadPeople, loadRoster, type RosterPerson } from "./roster";

/*
 * Self check-in from the Resovia Staff app. A person checks themselves in and
 * out with the phone's location; the record is the same attendance row the
 * Team & HR screens show (source "self"), so payroll and corrections work as
 * before. A press made offline reaches the server later with its own time.
 */

export type SelfCheckSettings = {
  selfCheckIn: boolean;
  fence: Fence | null;
  radiusM: number;
  outsideFence: OutsideFenceRule;
  requireLocation: boolean;
};

export const getSelfCheckSettings = async (
  tx: Tx,
  propertyId: string,
): Promise<SelfCheckSettings> => {
  const [s] = await tx.select().from(hrSettings).where(eq(hrSettings.propertyId, propertyId));
  const radiusM = s?.fenceRadiusM ?? DEFAULT_FENCE_RADIUS_M;
  return {
    selfCheckIn: s?.selfCheckIn ?? true,
    fence:
      s?.fenceLat != null && s.fenceLng != null
        ? { lat: s.fenceLat, lng: s.fenceLng, radiusM }
        : null,
    radiusM,
    outsideFence: s?.outsideFence ?? "flag",
    requireLocation: s?.requireLocation ?? true,
  };
};

export type SelfCheckSettingsInput = {
  selfCheckIn?: boolean;
  /** null clears the fence. */
  fence?: { lat: number; lng: number } | null;
  radiusM?: number;
  outsideFence?: OutsideFenceRule;
  requireLocation?: boolean;
};

/** Approvers change who may self check in and the fence around the property. */
export const setSelfCheckSettings = async (
  tx: Tx,
  actor: StaffActor,
  propertyId: string,
  input: SelfCheckSettingsInput,
): Promise<SelfCheckSettings> => {
  if (input.fence && !isGeoPoint(input.fence)) {
    throw new StaffError("invalid_request", "That location is not valid.");
  }
  if (input.radiusM !== undefined && (input.radiusM < 25 || input.radiusM > 5000)) {
    throw new StaffError("invalid_request", "The radius must be between 25 and 5,000 metres.");
  }
  const values = {
    ...(input.selfCheckIn !== undefined ? { selfCheckIn: input.selfCheckIn } : {}),
    ...(input.fence !== undefined
      ? { fenceLat: input.fence?.lat ?? null, fenceLng: input.fence?.lng ?? null }
      : {}),
    ...(input.radiusM !== undefined ? { fenceRadiusM: Math.round(input.radiusM) } : {}),
    ...(input.outsideFence !== undefined ? { outsideFence: input.outsideFence } : {}),
    ...(input.requireLocation !== undefined ? { requireLocation: input.requireLocation } : {}),
    updatedBy: actor.userId,
    updatedAt: new Date(),
  };
  await tx
    .insert(hrSettings)
    .values({ tenantId: actor.tenantId, propertyId, ...values })
    .onConflictDoUpdate({ target: [hrSettings.tenantId, hrSettings.propertyId], set: values });
  return getSelfCheckSettings(tx, propertyId);
};

/** The person's own profile at this property, by their login. */
const myProfile = async (
  tx: Tx,
  actor: Pick<StaffActor, "tenantId" | "userId">,
  propertyId: string,
): Promise<RosterPerson | null> => {
  const people = await loadPeople(tx, actor.tenantId, propertyId);
  return people.find((p) => p.userId === actor.userId) ?? null;
};

export type MyAttendance = {
  staff: { id: string; employeeCode: string; name: string } | null;
  today: IsoDate;
  timeZone: string;
  settings: {
    selfCheckIn: boolean;
    hasFence: boolean;
    radiusM: number;
    outsideFence: OutsideFenceRule;
    requireLocation: boolean;
  };
  day: {
    state: DayState;
    checkIn: string | null;
    checkOut: string | null;
    shift: { name: string; startTime: string; endTime: string } | null;
    remarks: Remark[];
  } | null;
  /** The check-in still waiting for a check-out (may be yesterday's, for a night shift). */
  open: { workDate: IsoDate; checkInAt: string } | null;
  /** The last 7 days, newest first. */
  recent: { date: IsoDate; state: DayState; checkIn: string | null; checkOut: string | null }[];
};

/** How long a check-in stays open for a check-out (covers a night shift). */
const OPEN_WINDOW_MS = 20 * 60 * 60 * 1000;

const openRecord = (tx: Tx, staffId: string, at: Date) =>
  tx
    .select()
    .from(attendanceRecords)
    .where(
      and(
        eq(attendanceRecords.staffId, staffId),
        isNotNull(attendanceRecords.checkInAt),
        isNull(attendanceRecords.checkOutAt),
        gte(attendanceRecords.checkInAt, new Date(at.getTime() - OPEN_WINDOW_MS)),
        lt(attendanceRecords.checkInAt, at),
      ),
    )
    .orderBy(desc(attendanceRecords.checkInAt))
    .limit(1)
    .then((r) => r[0] ?? null);

/** The Attendance screen of the app: today, the open check-in and the last week. */
export const getMyAttendance = async (
  tx: Tx,
  actor: StaffActor,
  propertyId: string,
  now: Date = new Date(),
): Promise<MyAttendance> => {
  const ctx = await hrContext(tx, actor, propertyId, now);
  const settings = await getSelfCheckSettings(tx, propertyId);
  const person = await myProfile(tx, actor, propertyId);
  const base = {
    today: ctx.today,
    timeZone: ctx.timeZone,
    settings: {
      selfCheckIn: settings.selfCheckIn,
      hasFence: settings.fence !== null,
      radiusM: settings.radiusM,
      outsideFence: settings.outsideFence,
      requireLocation: settings.requireLocation,
    },
  };
  if (!person) return { ...base, staff: null, day: null, open: null, recent: [] };

  const from = addDays(ctx.today, -6);
  const roster = await loadRoster(tx, ctx, actor.tenantId, from, ctx.today, { people: [person] });
  const d = roster.day(person, ctx.today);
  const open = await openRecord(tx, person.id, new Date(now.getTime() + 1));
  const recent: MyAttendance["recent"] = [];
  for (let i = 0; i < 7; i++) {
    const date = addDays(ctx.today, -i);
    const r = roster.day(person, date);
    recent.push({ date, state: r.state, checkIn: r.checkIn, checkOut: r.checkOut });
  }
  return {
    ...base,
    staff: { id: person.id, employeeCode: person.employeeCode, name: person.name },
    day: {
      state: d.state,
      checkIn: d.checkIn,
      checkOut: d.checkOut,
      shift: d.shift
        ? { name: d.shift.name, startTime: d.shift.startTime, endTime: d.shift.endTime }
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
          d.record?.checkInLocation?.inside === false ||
          d.record?.checkOutLocation?.inside === false,
      }),
    },
    open: open ? { workDate: open.workDate, checkInAt: open.checkInAt!.toISOString() } : null,
    recent,
  };
};

export type SelfCheckInput = {
  action: "in" | "out";
  /** When the button was pressed on the phone; defaults to now. */
  at?: Date;
  location: FixedPoint | null;
  /** Sent from the offline queue. */
  queued?: boolean;
};

export type SelfCheckResult = {
  action: "in" | "out";
  workDate: IsoDate;
  clock: string;
  lateMinutes: number;
  inside: boolean | null;
  distanceM: number | null;
  recordId: string;
  version: number;
};

/**
 * Check in or out. Refuses when self check-in is off, the person has no
 * profile here, the location is missing (when required) or outside a fence
 * set to refuse, or the time is in the future or over a day old. A check-in
 * on a day someone already marked absent, on leave or off is refused too:
 * that needs the manager.
 */
export const selfCheck = async (
  tx: Tx,
  actor: StaffActor,
  propertyId: string,
  input: SelfCheckInput,
  now: Date = new Date(),
): Promise<SelfCheckResult> => {
  const settings = await getSelfCheckSettings(tx, propertyId);
  if (!settings.selfCheckIn) {
    throw new StaffError("self_check_in_off", "Self check-in is turned off for this property.");
  }
  const person = await myProfile(tx, actor, propertyId);
  if (!person) {
    throw new StaffError("no_profile", "You are not on this property's team. Ask your manager.");
  }
  const at = input.at ?? now;
  const timing = judgeClientTime(at, now);
  if (timing === "future") {
    throw new StaffError(
      "invalid_request",
      "The phone's clock is ahead. Check the time and retry.",
    );
  }
  if (timing === "too_old") {
    throw new StaffError(
      "invalid_request",
      "This was recorded over a day ago. Ask your manager to correct the day.",
    );
  }
  if (input.location && !isGeoPoint(input.location)) {
    throw new StaffError("invalid_request", "That location is not valid.");
  }
  if (!input.location && settings.requireLocation) {
    throw new StaffError("location_required", "Turn on location to check in.");
  }
  const fence = checkFence(settings.fence, input.location);
  if (fence.inside === false && settings.outsideFence === "refuse") {
    throw new StaffError(
      "outside_fence",
      `You are about ${fence.distanceM} m from the property. Check in when you arrive.`,
      { distanceM: fence.distanceM, radiusM: settings.radiusM },
    );
  }
  const location: AttendanceLocation = input.location
    ? {
        lat: input.location.lat,
        lng: input.location.lng,
        accuracyM: input.location.accuracyM,
        distanceM: fence.distanceM,
        inside: fence.inside,
        deviceAt: at.toISOString(),
        queued: input.queued ?? false,
      }
    : null;
  const ctx = await hrContext(tx, actor, propertyId, now);
  const local = localDateTime(ctx.timeZone, at);

  if (input.action === "out") {
    const open = await openRecord(tx, person.id, at);
    if (!open) throw new StaffError("not_checked_in", "You have not checked in yet.");
    const [row] = await tx
      .update(attendanceRecords)
      .set({
        checkOutAt: at,
        checkOutLocation: location,
        version: sql`${attendanceRecords.version} + 1`,
        updatedAt: now,
      })
      .where(eq(attendanceRecords.id, open.id))
      .returning();
    return {
      action: "out",
      workDate: row!.workDate,
      clock: local.clock,
      lateMinutes: row!.lateMinutes,
      inside: fence.inside,
      distanceM: fence.distanceM,
      recordId: row!.id,
      version: row!.version,
    };
  }

  const date = local.date;
  const roster = await loadRoster(tx, ctx, actor.tenantId, date, date, { people: [person] });
  const day = roster.day(person, date);
  const record = day.record;
  if (record?.checkInAt) {
    throw new StaffError("already_checked_in", `You already checked in at ${day.checkIn}.`);
  }
  if (record && record.status !== "present" && record.status !== "half_day") {
    throw new StaffError(
      "day_marked",
      "This day is already marked as not working. Ask your manager.",
      { status: record.status },
    );
  }
  if (!record && date < ctx.today && day.correctionPending) {
    throw new StaffError("duplicate", "There is already an open correction for this day.");
  }
  const late = lateMinutes(local.clock, day.shift);
  const values = {
    status: record?.status ?? ("present" as const),
    checkInAt: at,
    checkInLocation: location,
    shiftId: day.shift?.id ?? null,
    lateMinutes: late,
    source: "self" as const,
    markedBy: actor.userId,
  };
  const [row] = record
    ? await tx
        .update(attendanceRecords)
        .set({ ...values, version: sql`${attendanceRecords.version} + 1`, updatedAt: now })
        .where(eq(attendanceRecords.id, record.id))
        .returning()
    : await tx
        .insert(attendanceRecords)
        .values({
          tenantId: actor.tenantId,
          propertyId,
          staffId: person.id,
          workDate: date,
          ...values,
        })
        .returning();
  return {
    action: "in",
    workDate: date,
    clock: local.clock,
    lateMinutes: late,
    inside: fence.inside,
    distanceM: fence.distanceM,
    recordId: row!.id,
    version: row!.version,
  };
};
