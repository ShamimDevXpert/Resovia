import { describe, expect, it } from "vitest";
import {
  canMark,
  clockToMinutes,
  dayState,
  employedOn,
  initialsOf,
  lateMinutes,
  leaveBalance,
  leaveDays,
  localDateTime,
  minutesToClock,
  monthRange,
  nextEmployeeCode,
  payrollCsv,
  payrollLine,
  plannedDay,
  rangesOverlap,
  remarksFor,
  shiftInstants,
  shiftLengthMinutes,
  summarizeDay,
  weekDates,
  weekStartOf,
  zonedToUtc,
  type PayrollDay,
} from "./index";

const DHAKA = "Asia/Dhaka";
const morning = { id: "m", startTime: "08:00", endTime: "16:00", graceMinutes: 10 };
const night = { id: "n", startTime: "22:00", endTime: "06:00", graceMinutes: 10 };

describe("clock and time zone", () => {
  it("parses and prints clocks", () => {
    expect(clockToMinutes("08:12")).toBe(492);
    expect(minutesToClock(492)).toBe("08:12");
    expect(minutesToClock(1440 + 30)).toBe("00:30");
    expect(() => clockToMinutes("24:00")).toThrow();
  });

  it("converts Dhaka wall time to UTC and back", () => {
    const at = zonedToUtc("2026-11-04", "08:00", DHAKA);
    expect(at.toISOString()).toBe("2026-11-04T02:00:00.000Z");
    expect(localDateTime(DHAKA, at)).toEqual({ date: "2026-11-04", clock: "08:00" });
  });

  it("handles a DST zone", () => {
    // New York in July is UTC-4.
    expect(zonedToUtc("2026-07-01", "09:00", "America/New_York").toISOString()).toBe(
      "2026-07-01T13:00:00.000Z",
    );
  });

  it("puts an overnight check-out on the next day", () => {
    const r = shiftInstants("2026-11-04", "22:05", "06:10", DHAKA);
    expect(r.checkInAt!.toISOString()).toBe("2026-11-04T16:05:00.000Z");
    expect(r.checkOutAt!.toISOString()).toBe("2026-11-05T00:10:00.000Z");
    const day = shiftInstants("2026-11-04", "08:00", "16:00", DHAKA);
    expect(day.checkOutAt!.toISOString()).toBe("2026-11-04T10:00:00.000Z");
    expect(shiftInstants("2026-11-04", null, null, DHAKA)).toEqual({
      checkInAt: null,
      checkOutAt: null,
    });
  });
});

describe("shifts and lateness", () => {
  it("measures shift length across midnight", () => {
    expect(shiftLengthMinutes(morning)).toBe(480);
    expect(shiftLengthMinutes(night)).toBe(480);
  });

  it("is late only past the grace", () => {
    expect(lateMinutes("08:10", morning)).toBe(0);
    expect(lateMinutes("08:12", morning)).toBe(12);
    expect(lateMinutes("07:50", morning)).toBe(0);
    expect(lateMinutes(null, morning)).toBe(0);
    expect(lateMinutes("09:00", null)).toBe(0);
  });

  it("handles a night shift across midnight", () => {
    expect(lateMinutes("22:30", night)).toBe(30);
    expect(lateMinutes("00:15", night)).toBe(135);
    expect(lateMinutes("21:45", night)).toBe(0);
  });
});

describe("planned day and state", () => {
  const person = { defaultShiftId: "m", weeklyOff: [5] };

  it("uses the default shift and weekly off when nothing is scheduled", () => {
    expect(plannedDay("2026-11-04", person, null)).toEqual({ shiftId: "m", off: false });
    // 2026-11-06 is a Friday.
    expect(plannedDay("2026-11-06", person, null)).toEqual({ shiftId: "m", off: true });
  });

  it("lets a schedule row win", () => {
    expect(plannedDay("2026-11-06", person, { shiftId: "n", isOff: false })).toEqual({
      shiftId: "n",
      off: false,
    });
    expect(plannedDay("2026-11-04", person, { shiftId: "m", isOff: true })).toEqual({
      shiftId: null,
      off: true,
    });
  });

  it("prefers the record, then leave, then off", () => {
    expect(dayState({ recordStatus: "absent", approvedLeave: true, plannedOff: true })).toBe(
      "absent",
    );
    expect(dayState({ recordStatus: null, approvedLeave: true, plannedOff: true })).toBe("leave");
    expect(dayState({ recordStatus: null, approvedLeave: false, plannedOff: true })).toBe("off");
    expect(dayState({ recordStatus: null, approvedLeave: false, plannedOff: false })).toBe(
      "not_marked",
    );
  });

  it("knows employment dates", () => {
    expect(employedOn("2026-11-04", { joinedOn: "2026-11-05", leftOn: null })).toBe(false);
    expect(employedOn("2026-11-04", { joinedOn: "2026-01-01", leftOn: "2026-11-04" })).toBe(true);
    expect(employedOn("2026-11-05", { joinedOn: null, leftOn: "2026-11-04" })).toBe(false);
  });
});

describe("remarks and summary", () => {
  const base = {
    shift: morning,
    approvedLeave: false,
    corrected: false,
    correctionPending: false,
    checkOutClock: null,
  };

  it("shows late and checkout pending", () => {
    expect(remarksFor({ ...base, state: "present", checkInClock: "08:12" })).toEqual([
      { kind: "late", minutes: 12 },
      { kind: "checkout_pending" },
    ]);
    expect(
      remarksFor({ ...base, state: "present", checkInClock: "08:00", checkOutClock: "16:00" }),
    ).toEqual([]);
  });

  it("shows approved leave, day off, half day and corrections", () => {
    expect(
      remarksFor({ ...base, state: "leave", checkInClock: null, approvedLeave: true }),
    ).toEqual([{ kind: "approved_leave" }]);
    expect(remarksFor({ ...base, state: "off", checkInClock: null })).toEqual([
      { kind: "day_off" },
    ]);
    expect(
      remarksFor({
        ...base,
        state: "half_day",
        checkInClock: "08:00",
        checkOutClock: "12:00",
        corrected: true,
        correctionPending: true,
      }),
    ).toEqual([{ kind: "half_day" }, { kind: "corrected" }, { kind: "correction_pending" }]);
  });

  it("never marks an absent person late", () => {
    expect(remarksFor({ ...base, state: "absent", checkInClock: "09:00" })).toEqual([]);
  });

  it("summarises the day", () => {
    expect(
      summarizeDay(["present", "half_day", "leave", "absent", "not_marked", "off", "present"]),
    ).toEqual({ active: 6, present: 3, leave: 1, absent: 1, notMarked: 1, off: 1 });
  });
});

describe("marking rules", () => {
  const today = "2026-11-04";
  it("allows today freely", () => {
    expect(canMark({ date: today, today, hasRecord: true, status: "absent" })).toBe("allowed");
  });
  it("allows a first mark on a past day but not a change", () => {
    expect(canMark({ date: "2026-11-03", today, hasRecord: false, status: "present" })).toBe(
      "allowed",
    );
    expect(canMark({ date: "2026-11-03", today, hasRecord: true, status: "present" })).toBe(
      "correction_required",
    );
  });
  it("only plans leave and days off ahead", () => {
    expect(canMark({ date: "2026-11-05", today, hasRecord: false, status: "present" })).toBe(
      "future_date",
    );
    expect(canMark({ date: "2026-11-05", today, hasRecord: false, status: "leave" })).toBe(
      "allowed",
    );
  });
});

describe("weeks and months", () => {
  it("starts the week on Saturday", () => {
    // 2026-11-04 is a Wednesday; the Saturday before is 2026-10-31.
    expect(weekStartOf("2026-11-04")).toBe("2026-10-31");
    expect(weekStartOf("2026-10-31")).toBe("2026-10-31");
    expect(weekDates("2026-10-31")).toHaveLength(7);
    expect(weekDates("2026-10-31")[6]).toBe("2026-11-06");
  });

  it("knows month ranges", () => {
    expect(monthRange("2026-02")).toEqual({ from: "2026-02-01", to: "2026-02-28", days: 28 });
    expect(monthRange("2028-02").days).toBe(29);
    expect(monthRange("2026-12")).toEqual({ from: "2026-12-01", to: "2026-12-31", days: 31 });
    expect(() => monthRange("2026-13")).toThrow();
  });
});

describe("leave", () => {
  it("counts leave days without weekly offs", () => {
    // Wed 4 to Sat 7 Nov, Friday off: 3 days.
    expect(leaveDays("2026-11-04", "2026-11-07", [5])).toBe(3);
    expect(leaveDays("2026-11-04", "2026-11-04", [])).toBe(1);
    expect(leaveDays("2026-11-05", "2026-11-04", [])).toBe(0);
  });

  it("detects overlap", () => {
    const a = { start: "2026-11-04", end: "2026-11-06" };
    expect(rangesOverlap(a, { start: "2026-11-06", end: "2026-11-08" })).toBe(true);
    expect(rangesOverlap(a, { start: "2026-11-07", end: "2026-11-08" })).toBe(false);
  });

  it("computes the balance", () => {
    const requests = [
      { leaveTypeId: "c", status: "approved" as const, days: 3 },
      { leaveTypeId: "c", status: "pending" as const, days: 2 },
      { leaveTypeId: "c", status: "rejected" as const, days: 5 },
      { leaveTypeId: "s", status: "approved" as const, days: 1 },
    ];
    expect(leaveBalance({ leaveTypeId: "c", annualDays: 10, paid: true, requests })).toEqual({
      leaveTypeId: "c",
      entitled: 10,
      used: 3,
      pending: 2,
      remaining: 5,
    });
    expect(
      leaveBalance({ leaveTypeId: "u", annualDays: 0, paid: false, requests }).remaining,
    ).toBeNull();
  });
});

describe("payroll", () => {
  const d = (state: PayrollDay["state"], paidLeave = false, late = 0): PayrollDay => ({
    state,
    paidLeave,
    lateMinutes: late,
  });

  it("pays a full month in full", () => {
    const days = [...Array(26)].map(() => d("present")).concat([...Array(4)].map(() => d("off")));
    const line = payrollLine({ daysInPeriod: 30, days, basePaisa: 3_000_000, basis: "monthly" });
    expect(line.grossPaisa).toBe(3_000_000);
    expect(line.payableHalfDays).toBe(60);
  });

  it("deducts absent, unpaid leave and unmarked days", () => {
    const days = [
      ...[...Array(20)].map(() => d("present", false, 0)),
      d("half_day"),
      d("absent"),
      d("leave", true),
      d("leave", false),
      d("not_marked"),
      ...[...Array(5)].map(() => d("off")),
    ];
    const line = payrollLine({ daysInPeriod: 30, days, basePaisa: 3_000_000, basis: "monthly" });
    // 20 + 0.5 + 1 (paid leave) + 5 off = 26.5 days of 30.
    expect(line.payableHalfDays).toBe(53);
    expect(line.grossPaisa).toBe(2_650_000);
    expect(line).toMatchObject({
      present: 20,
      halfDays: 1,
      absent: 1,
      paidLeave: 1,
      unpaidLeave: 1,
      notMarked: 1,
      off: 5,
    });
  });

  it("prorates someone who joined mid-month", () => {
    const days = [...Array(10)].map(() => d("present"));
    const line = payrollLine({ daysInPeriod: 30, days, basePaisa: 3_000_000, basis: "monthly" });
    expect(line.employedDays).toBe(10);
    expect(line.grossPaisa).toBe(1_000_000);
  });

  it("pays daily workers per day, without days off", () => {
    const days = [d("present", false, 15), d("half_day"), d("off"), d("leave", true)];
    const line = payrollLine({ daysInPeriod: 30, days, basePaisa: 80_000, basis: "daily" });
    expect(line.grossPaisa).toBe(200_000);
    expect(line.lateDays).toBe(1);
    expect(line.lateMinutes).toBe(15);
  });

  it("rounds to the paisa", () => {
    const line = payrollLine({
      daysInPeriod: 31,
      days: [d("present")],
      basePaisa: 1_000_000,
      basis: "monthly",
    });
    expect(line.grossPaisa).toBe(32_258);
    expect(Number.isInteger(line.grossPaisa)).toBe(true);
  });

  it("writes a CSV with totals", () => {
    const line = payrollLine({
      daysInPeriod: 30,
      days: [d("present")],
      basePaisa: 3_000_000,
      basis: "monthly",
    });
    const csv = payrollCsv([
      {
        ...line,
        employeeCode: "EMP001",
        name: 'Imran "IH" Hasan',
        department: "Front office",
        designation: null,
      },
    ]);
    const lines = csv
      .replace(/^\uFEFF/, "")
      .trim()
      .split("\r\n");
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain("Gross pay (Tk)");
    expect(lines[1]).toContain('"Imran ""IH"" Hasan"');
    expect(lines[1]!.endsWith(",30000.00,1000.00")).toBe(true);
    expect(lines[2]!.endsWith(",1000.00")).toBe(true);
    expect(payrollCsv([], "bn")).toContain("মোট বেতন");
  });
});

describe("people", () => {
  it("numbers employees", () => {
    expect(nextEmployeeCode([])).toBe("EMP001");
    expect(nextEmployeeCode(["EMP009", "X-1", "EMP002"])).toBe("EMP010");
  });
  it("makes initials", () => {
    expect(initialsOf("Imran Hasan")).toBe("IH");
    expect(initialsOf("  mitu  ")).toBe("M");
  });
});
