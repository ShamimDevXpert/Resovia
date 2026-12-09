import type { BoardRoom } from "../bookings/types";
import type { IsoDate } from "../rates/dates";
import type { Paisa } from "../rates/types";
import { roundBps } from "./math";

/** A fee rule: a flat amount, or a share of one night's rate in basis points (50% = 5000). */
export type FeeRule = { mode: "flat"; amount: Paisa } | { mode: "percent_of_night"; bps: number };

export type StayPolicy = {
  /** "HH:MM", property local time. */
  checkInTime: string;
  checkOutTime: string;
  earlyCheckInFee: FeeRule;
  lateCheckOutFee: FeeRule;
};

export const DEFAULT_STAY_POLICY: StayPolicy = {
  checkInTime: "14:00",
  checkOutTime: "12:00",
  earlyCheckInFee: { mode: "percent_of_night", bps: 5000 },
  lateCheckOutFee: { mode: "percent_of_night", bps: 5000 },
};

const HH_MM = /^([01]\d|2[0-3]):[0-5]\d$/;

export const isClockTime = (value: string): boolean => HH_MM.test(value);

/** The property's local date and "HH:MM" at an instant. */
export const localClock = (now: Date, timeZone: string): { date: IsoDate; time: string } => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    time: `${get("hour")}:${get("minute")}`,
  };
};

export const feeAmount = (rule: FeeRule, nightRate: Paisa): Paisa => {
  if (rule.mode === "flat") {
    if (!Number.isInteger(rule.amount) || rule.amount < 0)
      throw new Error("Fee must be whole paisa");
    return rule.amount;
  }
  if (!Number.isInteger(rule.bps) || rule.bps < 0 || rule.bps > 10_000) {
    throw new Error("Fee share must be 0-10000 basis points");
  }
  return roundBps(nightRate, rule.bps);
};

/**
 * Early check-in: arriving on the arrival day before the property's check-in
 * time. A guest who arrives after the arrival day is late, not early.
 */
export const earlyCheckIn = (input: {
  now: Date;
  timeZone: string;
  arrival: IsoDate;
  policy: StayPolicy;
  firstNightRate: Paisa;
}): { early: boolean; fee: Paisa } => {
  const clock = localClock(input.now, input.timeZone);
  const early = clock.date === input.arrival && clock.time < input.policy.checkInTime;
  return { early, fee: early ? feeAmount(input.policy.earlyCheckInFee, input.firstNightRate) : 0 };
};

/** Late check-out: leaving after the check-out time on the departure day, or any time after it. */
export const lateCheckOut = (input: {
  now: Date;
  timeZone: string;
  departure: IsoDate;
  policy: StayPolicy;
  lastNightRate: Paisa;
}): { late: boolean; fee: Paisa } => {
  const clock = localClock(input.now, input.timeZone);
  const late =
    clock.date > input.departure ||
    (clock.date === input.departure && clock.time > input.policy.checkOutTime);
  return { late, fee: late ? feeAmount(input.policy.lateCheckOutFee, input.lastNightRate) : 0 };
};

export type CheckOutBlock = "balance_due" | "refund_due";

/**
 * Check-out needs a settled folio. A positive balance blocks unless the bill
 * goes to a company (the balance becomes a receivable). A negative balance
 * means the guest overpaid: refund it first.
 */
export const checkOutGuard = (input: {
  balance: Paisa;
  billToCompany: boolean;
}): { ok: true; receivable: Paisa } | { ok: false; reason: CheckOutBlock; amount: Paisa } => {
  if (input.balance > 0 && !input.billToCompany) {
    return { ok: false, reason: "balance_due", amount: input.balance };
  }
  if (input.balance < 0) return { ok: false, reason: "refund_due", amount: -input.balance };
  return { ok: true, receivable: Math.max(0, input.balance) };
};

export type CheckInRoomOption = BoardRoom & { ready: boolean; needsOverride: boolean };

/**
 * Rooms offered at check-in. A room is ready when it is vacant and clean.
 * Dirty rooms can be chosen only with a manager override; occupied and
 * out-of-order rooms never.
 */
export const checkInRoomOptions = (rooms: readonly BoardRoom[]): CheckInRoomOption[] =>
  rooms
    .filter((r) => r.isActive && r.status !== "occupied" && r.status !== "out_of_order")
    .map((r) => ({
      ...r,
      ready: r.status === "vacant_clean",
      needsOverride: r.status !== "vacant_clean",
    }))
    .sort(
      (a, b) =>
        Number(b.ready) - Number(a.ready) ||
        a.number.localeCompare(b.number, "en", { numeric: true }),
    );

export const canUseRoomForCheckIn = (
  room: Pick<BoardRoom, "isActive" | "status">,
  managerOverride: boolean,
): { ok: true } | { ok: false; reason: "not_ready" | "unavailable" } => {
  if (!room.isActive || room.status === "occupied" || room.status === "out_of_order") {
    return { ok: false, reason: "unavailable" };
  }
  if (room.status !== "vacant_clean" && !managerOverride) return { ok: false, reason: "not_ready" };
  return { ok: true };
};

/** Room-night charges for one stay line: one per night, in stay order. */
export const roomNightCharges = (input: {
  roomLabel: string;
  checkIn: IsoDate;
  nightlyRates: readonly Paisa[];
  addDays: (date: IsoDate, days: number) => IsoDate;
}) =>
  input.nightlyRates.map((amount, i) => {
    const serviceDate = input.addDays(input.checkIn, i);
    return {
      kind: "room" as const,
      description: `Room ${input.roomLabel}, night of ${serviceDate}`,
      amount,
      serviceDate,
      serviceCharge: true,
      vat: true,
    };
  });
