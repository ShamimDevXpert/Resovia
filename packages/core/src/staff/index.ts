/**
 * Team & HR rules: attendance, remarks, shifts, leave and payroll maths.
 * Pure functions only; the database layer loads rows and calls these.
 *
 * Dates are property-calendar ISO dates (YYYY-MM-DD). Clock times are local
 * "HH:MM" in the property's time zone; check-in/out are stored as UTC instants.
 */
import { paisaToCsv, toCsv } from "../reports/index";
import { addDays, dayOfWeek, diffDays, isIsoDate, type IsoDate } from "../rates/dates";

export const HR_MODES = ["easy", "full"] as const;
export type HrMode = (typeof HR_MODES)[number];

export const ATTENDANCE_STATUSES = ["present", "half_day", "absent", "leave", "off"] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];
/** What a row shows on the daily board: a marked status, or not yet marked. */
export type DayState = AttendanceStatus | "not_marked";

export const EMPLOYMENT_TYPES = ["full_time", "part_time", "contract", "daily"] as const;
export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];

export const SALARY_BASES = ["monthly", "daily"] as const;
export type SalaryBasis = (typeof SALARY_BASES)[number];

export const STAFF_STATUSES = ["active", "inactive"] as const;
export type StaffStatus = (typeof STAFF_STATUSES)[number];

export const LEAVE_STATUSES = ["pending", "approved", "rejected", "cancelled"] as const;
export type LeaveStatus = (typeof LEAVE_STATUSES)[number];

export const CORRECTION_STATUSES = ["pending", "approved", "rejected"] as const;
export type CorrectionStatus = (typeof CORRECTION_STATUSES)[number];

export const ATTENDANCE_SOURCES = ["manual", "bulk", "correction", "leave", "self"] as const;
export type AttendanceSource = (typeof ATTENDANCE_SOURCES)[number];

/** Default grace before a check-in counts as late. */
export const DEFAULT_GRACE_MINUTES = 10;
/** The Bangladesh work week starts on Saturday (0 = Sunday … 6 = Saturday). */
export const WEEK_START_DAY = 6;
/** Friday off by default. */
export const DEFAULT_WEEKLY_OFF: readonly number[] = [5];

/** Bangladesh Labour Act defaults: casual 10, sick 14, earned ~1 day per 18 worked. */
export const DEFAULT_LEAVE_TYPES = [
  { code: "casual", name: "Casual leave", nameBn: "নৈমিত্তিক ছুটি", paid: true, annualDays: 10 },
  { code: "sick", name: "Sick leave", nameBn: "অসুস্থতাজনিত ছুটি", paid: true, annualDays: 14 },
  { code: "earned", name: "Earned leave", nameBn: "অর্জিত ছুটি", paid: true, annualDays: 16 },
  { code: "unpaid", name: "Unpaid leave", nameBn: "বিনা বেতনে ছুটি", paid: false, annualDays: 0 },
] as const;

/* ---------- clock and time zone ---------- */

const CLOCK = /^([01]\d|2[0-3]):([0-5]\d)$/;
export const isClock = (value: string): boolean => CLOCK.test(value);

export const clockToMinutes = (hhmm: string): number => {
  const m = CLOCK.exec(hhmm);
  if (!m) throw new Error(`invalid clock ${hhmm}`);
  return Number(m[1]) * 60 + Number(m[2]);
};

export const minutesToClock = (minutes: number): string => {
  const m = ((minutes % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};

const partsIn = (timeZone: string, at: Date) => {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return {
    date: `${get("year")}-${String(get("month")).padStart(2, "0")}-${String(get("day")).padStart(2, "0")}`,
    minutes: get("hour") * 60 + get("minute"),
    ms: Date.UTC(
      get("year"),
      get("month") - 1,
      get("day"),
      get("hour"),
      get("minute"),
      get("second"),
    ),
  };
};

/** The local date and "HH:MM" of an instant in a time zone. */
export const localDateTime = (timeZone: string, at: Date): { date: IsoDate; clock: string } => {
  const p = partsIn(timeZone, at);
  return { date: p.date, clock: minutesToClock(p.minutes) };
};

/**
 * The UTC instant of a local wall-clock time. Two passes handle zones with
 * DST; Asia/Dhaka has none, so one pass is already exact there.
 */
export const zonedToUtc = (date: IsoDate, clock: string, timeZone: string): Date => {
  if (!isIsoDate(date)) throw new Error(`invalid date ${date}`);
  const wall = Date.parse(`${date}T${minutesToClock(clockToMinutes(clock))}:00Z`);
  let guess = wall;
  for (let i = 0; i < 2; i++) {
    const offset = partsIn(timeZone, new Date(guess)).ms - guess;
    guess = wall - offset;
  }
  return new Date(guess);
};

/**
 * Check-in and check-out instants for a work date. A check-out at or before the
 * check-in clock is taken as the next morning (night shifts).
 */
export const shiftInstants = (
  date: IsoDate,
  checkIn: string | null,
  checkOut: string | null,
  timeZone: string,
): { checkInAt: Date | null; checkOutAt: Date | null } => {
  const checkInAt = checkIn ? zonedToUtc(date, checkIn, timeZone) : null;
  if (!checkOut) return { checkInAt, checkOutAt: null };
  const overnight = checkIn !== null && clockToMinutes(checkOut) <= clockToMinutes(checkIn);
  return {
    checkInAt,
    checkOutAt: zonedToUtc(overnight ? addDays(date, 1) : date, checkOut, timeZone),
  };
};

/* ---------- shifts and lateness ---------- */

export type ShiftLike = { id: string; startTime: string; endTime: string; graceMinutes: number };

/** Minutes worked by the shift, wrapping past midnight. */
export const shiftLengthMinutes = (shift: Pick<ShiftLike, "startTime" | "endTime">): number => {
  const len = clockToMinutes(shift.endTime) - clockToMinutes(shift.startTime);
  return len <= 0 ? len + 1440 : len;
};

/**
 * Minutes late against the shift start, or 0 when within grace. Check-ins
 * before the start (or more than 12 h after, which is an early arrival for a
 * night shift) are not late.
 */
export const lateMinutes = (
  checkInClock: string | null,
  shift: Pick<ShiftLike, "startTime" | "graceMinutes"> | null,
): number => {
  if (!checkInClock || !shift) return 0;
  let diff = clockToMinutes(checkInClock) - clockToMinutes(shift.startTime);
  if (diff < -720) diff += 1440;
  if (diff > 720) diff -= 1440;
  return diff > shift.graceMinutes ? diff : 0;
};

/* ---------- the daily board ---------- */

export type PlannedDay = {
  /** Shift that applies (schedule row, else the person's default shift). */
  shiftId: string | null;
  /** Scheduled day off or weekly off. */
  off: boolean;
};

/**
 * Which shift and whether it is a day off for one person on one date: an
 * explicit schedule row wins, then the default shift and weekly off days.
 */
export const plannedDay = (
  date: IsoDate,
  person: { defaultShiftId: string | null; weeklyOff: readonly number[] },
  scheduled: { shiftId: string | null; isOff: boolean } | null,
): PlannedDay => {
  if (scheduled)
    return { shiftId: scheduled.isOff ? null : scheduled.shiftId, off: scheduled.isOff };
  return {
    shiftId: person.defaultShiftId,
    off: person.weeklyOff.includes(dayOfWeek(date)),
  };
};

/**
 * The state shown for a day: the marked record wins; otherwise approved leave
 * reads as leave and a planned day off as off; anything else is not marked.
 */
export const dayState = (input: {
  recordStatus: AttendanceStatus | null;
  approvedLeave: boolean;
  plannedOff: boolean;
}): DayState => {
  if (input.recordStatus) return input.recordStatus;
  if (input.approvedLeave) return "leave";
  if (input.plannedOff) return "off";
  return "not_marked";
};

export type Remark =
  | { kind: "late"; minutes: number }
  | { kind: "checkout_pending" }
  | { kind: "approved_leave" }
  | { kind: "day_off" }
  | { kind: "half_day" }
  | { kind: "corrected" }
  | { kind: "correction_pending" }
  /** Checked in from the Resovia Staff app. */
  | { kind: "self_check_in" }
  /** The phone was outside the property fence at check-in or check-out. */
  | { kind: "outside_fence" };

/** Remark chips for one row, in display order. */
export const remarksFor = (input: {
  state: DayState;
  checkInClock: string | null;
  checkOutClock: string | null;
  shift: Pick<ShiftLike, "startTime" | "graceMinutes"> | null;
  approvedLeave: boolean;
  corrected: boolean;
  correctionPending: boolean;
  selfCheckIn?: boolean;
  outsideFence?: boolean;
}): Remark[] => {
  const out: Remark[] = [];
  const working = input.state === "present" || input.state === "half_day";
  if (working) {
    const late = lateMinutes(input.checkInClock, input.shift);
    if (late > 0) out.push({ kind: "late", minutes: late });
    if (input.checkInClock && !input.checkOutClock) out.push({ kind: "checkout_pending" });
  }
  if (input.state === "half_day") out.push({ kind: "half_day" });
  if (input.state === "leave" && input.approvedLeave) out.push({ kind: "approved_leave" });
  if (input.state === "off") out.push({ kind: "day_off" });
  if (input.corrected) out.push({ kind: "corrected" });
  if (input.correctionPending) out.push({ kind: "correction_pending" });
  if (input.selfCheckIn) out.push({ kind: "self_check_in" });
  if (input.outsideFence) out.push({ kind: "outside_fence" });
  return out;
};

export type DaySummary = {
  active: number;
  present: number;
  leave: number;
  absent: number;
  notMarked: number;
  off: number;
};

/** The summary strip. Half days count as present; days off are not "active" today. */
export const summarizeDay = (states: readonly DayState[]): DaySummary => {
  const s: DaySummary = { active: 0, present: 0, leave: 0, absent: 0, notMarked: 0, off: 0 };
  for (const state of states) {
    if (state === "off") {
      s.off += 1;
      continue;
    }
    s.active += 1;
    if (state === "present" || state === "half_day") s.present += 1;
    else if (state === "leave") s.leave += 1;
    else if (state === "absent") s.absent += 1;
    else s.notMarked += 1;
  }
  return s;
};

/** Whether someone is employed on a date. */
export const employedOn = (
  date: IsoDate,
  person: { joinedOn: IsoDate | null; leftOn: IsoDate | null },
): boolean =>
  (person.joinedOn === null || person.joinedOn <= date) &&
  (person.leftOn === null || person.leftOn >= date);

/* ---------- edit windows ---------- */

export type MarkDecision = "allowed" | "future_date" | "correction_required";

/**
 * Marking rules. Today (the property's business date) can be marked and
 * re-marked freely. A past day can be marked once if nobody marked it; changing
 * a past day's record needs an approved correction. Future dates only take
 * leave and day off (planning ahead), never present or absent.
 */
export const canMark = (input: {
  date: IsoDate;
  today: IsoDate;
  hasRecord: boolean;
  status: AttendanceStatus;
}): MarkDecision => {
  if (input.date > input.today) {
    return input.status === "leave" || input.status === "off" ? "allowed" : "future_date";
  }
  if (input.date === input.today) return "allowed";
  return input.hasRecord ? "correction_required" : "allowed";
};

/** Present or half day may carry times; other statuses never do. */
export const keepsTimes = (status: AttendanceStatus): boolean =>
  status === "present" || status === "half_day";

/* ---------- weeks ---------- */

/** The first day (Saturday) of the work week containing `date`. */
export const weekStartOf = (date: IsoDate, startDay = WEEK_START_DAY): IsoDate => {
  const back = (dayOfWeek(date) - startDay + 7) % 7;
  return addDays(date, -back);
};

export const weekDates = (start: IsoDate): IsoDate[] =>
  Array.from({ length: 7 }, (_, i) => addDays(start, i));

/* ---------- months ---------- */

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;
export const isMonth = (value: string): boolean => MONTH.test(value);

export const monthRange = (month: string): { from: IsoDate; to: IsoDate; days: number } => {
  const m = MONTH.exec(month);
  if (!m) throw new Error(`invalid month ${month}`);
  const from = `${month}-01`;
  const next =
    m[2] === "12"
      ? `${Number(m[1]) + 1}-01-01`
      : `${m[1]}-${String(Number(m[2]) + 1).padStart(2, "0")}-01`;
  const days = diffDays(from, next);
  return { from, to: addDays(next, -1), days };
};

export const monthOf = (date: IsoDate): string => date.slice(0, 7);

/* ---------- leave ---------- */

/**
 * Leave days in [start, end] inclusive, not counting weekly off days.
 * Returns 0 for an empty or inverted range.
 */
export const leaveDays = (start: IsoDate, end: IsoDate, weeklyOff: readonly number[]): number => {
  const span = diffDays(start, end) + 1;
  let n = 0;
  for (let i = 0; i < span; i++) {
    if (!weeklyOff.includes(dayOfWeek(addDays(start, i)))) n += 1;
  }
  return n;
};

export const rangesOverlap = (
  a: { start: IsoDate; end: IsoDate },
  b: { start: IsoDate; end: IsoDate },
) => a.start <= b.end && b.start <= a.end;

export type LeaveBalance = {
  leaveTypeId: string;
  entitled: number;
  used: number;
  pending: number;
  /** Null for unlimited (unpaid) types. */
  remaining: number | null;
};

/** Balance for one type in a year: approved days used and pending days held. */
export const leaveBalance = (input: {
  leaveTypeId: string;
  annualDays: number;
  paid: boolean;
  requests: readonly { leaveTypeId: string; status: LeaveStatus; days: number }[];
}): LeaveBalance => {
  let used = 0;
  let pending = 0;
  for (const r of input.requests) {
    if (r.leaveTypeId !== input.leaveTypeId) continue;
    if (r.status === "approved") used += r.days;
    if (r.status === "pending") pending += r.days;
  }
  return {
    leaveTypeId: input.leaveTypeId,
    entitled: input.annualDays,
    used,
    pending,
    remaining: input.paid ? input.annualDays - used - pending : null,
  };
};

/* ---------- payroll ---------- */

export type PayrollDay = {
  state: DayState;
  /** True when a leave day is paid (paid leave type, or leave marked by hand). */
  paidLeave: boolean;
  lateMinutes: number;
};

export type PayrollLine = {
  daysInPeriod: number;
  employedDays: number;
  present: number;
  halfDays: number;
  absent: number;
  paidLeave: number;
  unpaidLeave: number;
  off: number;
  notMarked: number;
  lateDays: number;
  lateMinutes: number;
  /** Paid days counted in halves, so 21.5 days = 43. */
  payableHalfDays: number;
  basePaisa: number;
  basis: SalaryBasis;
  grossPaisa: number;
};

/**
 * One person's month. Paid: present, half of a half day, paid leave and days
 * off (monthly basis only). Not paid: absent, unpaid leave and days nobody marked.
 * Monthly pay = base × paid days ÷ days in the month (rounded to the paisa);
 * daily pay = base × days worked or on paid leave.
 */
export const payrollLine = (input: {
  daysInPeriod: number;
  days: readonly PayrollDay[];
  basePaisa: number;
  basis: SalaryBasis;
}): PayrollLine => {
  const line: PayrollLine = {
    daysInPeriod: input.daysInPeriod,
    employedDays: input.days.length,
    present: 0,
    halfDays: 0,
    absent: 0,
    paidLeave: 0,
    unpaidLeave: 0,
    off: 0,
    notMarked: 0,
    lateDays: 0,
    lateMinutes: 0,
    payableHalfDays: 0,
    basePaisa: input.basePaisa,
    basis: input.basis,
    grossPaisa: 0,
  };
  for (const d of input.days) {
    if (d.lateMinutes > 0) {
      line.lateDays += 1;
      line.lateMinutes += d.lateMinutes;
    }
    switch (d.state) {
      case "present":
        line.present += 1;
        line.payableHalfDays += 2;
        break;
      case "half_day":
        line.halfDays += 1;
        line.payableHalfDays += 1;
        break;
      case "absent":
        line.absent += 1;
        break;
      case "leave":
        if (d.paidLeave) {
          line.paidLeave += 1;
          line.payableHalfDays += 2;
        } else line.unpaidLeave += 1;
        break;
      case "off":
        line.off += 1;
        if (input.basis === "monthly") line.payableHalfDays += 2;
        break;
      case "not_marked":
        line.notMarked += 1;
        break;
    }
  }
  if (input.basis === "monthly") {
    const denom = 2 * Math.max(1, input.daysInPeriod);
    line.grossPaisa = Math.round((input.basePaisa * line.payableHalfDays) / denom);
  } else {
    line.grossPaisa = Math.round((input.basePaisa * line.payableHalfDays) / 2);
  }
  return line;
};

export type PayrollRow = PayrollLine & {
  employeeCode: string;
  name: string;
  department: string | null;
  designation: string | null;
};

const PAYROLL_HEAD: Record<"en" | "bn", string[]> = {
  en: [
    "Employee ID",
    "Name",
    "Department",
    "Designation",
    "Days in month",
    "Employed days",
    "Present",
    "Half days",
    "Absent",
    "Paid leave",
    "Unpaid leave",
    "Days off",
    "Not marked",
    "Late days",
    "Late minutes",
    "Payable days",
    "Salary basis",
    "Base salary (Tk)",
    "Gross pay (Tk)",
  ],
  bn: [
    "কর্মী আইডি",
    "নাম",
    "বিভাগ",
    "পদবি",
    "মাসের দিন",
    "কর্মরত দিন",
    "উপস্থিত",
    "অর্ধদিবস",
    "অনুপস্থিত",
    "সবেতন ছুটি",
    "বিনা বেতনে ছুটি",
    "সাপ্তাহিক ছুটি",
    "চিহ্নিত হয়নি",
    "দেরির দিন",
    "দেরির মিনিট",
    "বেতনযোগ্য দিন",
    "বেতনের ভিত্তি",
    "মূল বেতন (টাকা)",
    "মোট বেতন (টাকা)",
  ],
};

/** Payroll CSV with a total row. Money is plain Taka with two decimals. */
export const payrollCsv = (rows: readonly PayrollRow[], lang: "en" | "bn" = "en"): string => {
  const total = rows.reduce((sum, r) => sum + r.grossPaisa, 0);
  return toCsv([
    PAYROLL_HEAD[lang],
    ...rows.map((r) => [
      r.employeeCode,
      r.name,
      r.department ?? "",
      r.designation ?? "",
      r.daysInPeriod,
      r.employedDays,
      r.present,
      r.halfDays,
      r.absent,
      r.paidLeave,
      r.unpaidLeave,
      r.off,
      r.notMarked,
      r.lateDays,
      r.lateMinutes,
      (r.payableHalfDays / 2).toFixed(1),
      r.basis,
      paisaToCsv(r.basePaisa),
      paisaToCsv(r.grossPaisa),
    ]),
    [
      lang === "bn" ? "মোট" : "Total",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      paisaToCsv(total),
    ],
  ]);
};

/* ---------- people ---------- */

/** Next "EMP001"-style code after the highest numeric one in use. */
export const nextEmployeeCode = (existing: readonly string[]): string => {
  let max = 0;
  for (const code of existing) {
    const m = /^EMP(\d+)$/.exec(code);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `EMP${String(max + 1).padStart(3, "0")}`;
};

/** Up to two initials for an avatar. */
export const initialsOf = (name: string): string =>
  name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
