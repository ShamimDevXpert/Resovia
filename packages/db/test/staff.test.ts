import { randomUUID } from "node:crypto";
import { addDays, todayIn } from "@resovia/core/rates";
import { monthOf, weekStartOf } from "@resovia/core/staff";
import { eq, isNull } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../src/client";
import * as s from "../src/schema/index";
import {
  attendanceHistory,
  cancelLeave,
  changeRole,
  copyWeek,
  createDepartment,
  createPerson,
  createShift,
  decideCorrection,
  decideLeave,
  getAttendanceDay,
  getLeaveOverview,
  getStaffOverview,
  getWeekSchedule,
  listCorrections,
  listDepartments,
  listPeople,
  listRolesWithMembers,
  markAllNotMarked,
  markAttendance,
  payrollMonth,
  requestCorrection,
  requestLeave,
  setHrMode,
  setSchedule,
  StaffError,
  updatePerson,
  type StaffActor,
} from "../src/staff/index";
import { withTenant } from "../src/with-tenant";
import { TEST_APP_URL, TEST_OWNER_URL } from "./env";

const app = createDb(TEST_APP_URL);
const owner = createDb(TEST_OWNER_URL);

const T = randomUUID();
const OTHER = randomUUID();
const OWNER = `owner-${T}`;
const HR = `hr-${T}`;
const MANAGER = `manager-${T}`;
const MITU = `mitu-${T}`;
const TODAY = todayIn("Asia/Dhaka");
const D = (n: number) => addDays(TODAY, n);
let propertyId = "";

const hr: StaffActor = {
  tenantId: T,
  userId: HR,
  canApprove: true,
  canPayroll: true,
  isOwner: false,
  fullHrFeature: true,
};
const manager: StaffActor = { ...hr, userId: MANAGER };
const boss: StaffActor = { ...hr, userId: OWNER, isOwner: true };
const clerk: StaffActor = { ...hr, userId: MITU, canApprove: false, canPayroll: false };

const inTenant = <R>(fn: Parameters<typeof withTenant<R>>[1], tenantId = T) =>
  withTenant({ tenantId, userId: HR, propertyId }, fn, app.db);

const expectCode = async (promise: Promise<unknown>, code: string) => {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(StaffError);
  expect((err as StaffError).code).toBe(code);
};

const ids: Record<string, string> = {};

beforeAll(async () => {
  const db = owner.db;
  for (const id of [T, OTHER])
    await db.insert(s.tenants).values({ id, name: "HR", slug: `hr-${id}` });
  const [p] = await db
    .insert(s.properties)
    .values({ tenantId: T, type: "hotel", name: "Lake View", slug: "main" })
    .returning();
  propertyId = p!.id;
  const roleIds = new Map(
    (await db.select().from(s.roles).where(isNull(s.roles.tenantId))).map((r) => [r.key, r.id]),
  );
  for (const [id, role, name] of [
    [OWNER, "owner", "Rafiq Owner"],
    [HR, "hr", "Hasina HR"],
    [MANAGER, "manager", "Nusrat Manager"],
    [MITU, "housekeeping", "Mitu Islam"],
  ] as const) {
    await db.insert(s.user).values({ id, name, email: `${id}@t.test` });
    await db.insert(s.memberships).values({ tenantId: T, userId: id, roleId: roleIds.get(role)! });
  }
});

afterAll(async () => {
  for (const id of [T, OTHER]) {
    await owner.db.delete(s.tenants).where(eq(s.tenants.id, id));
  }
  await app.close();
  await owner.close();
});

describe("people", () => {
  it("gives every member a profile with an employee code, once", async () => {
    const people = await inTenant((tx) => listPeople(tx, hr, propertyId));
    expect(people.map((p) => p.employeeCode)).toEqual(["EMP001", "EMP002", "EMP003", "EMP004"]);
    expect(people.find((p) => p.userId === MITU)).toMatchObject({
      name: "Mitu Islam",
      role: "housekeeping",
      weeklyOff: [5],
      salary: { basis: "monthly", basePaisa: 0 },
    });
    for (const p of people) ids[p.userId!] = p.id;
    const again = await inTenant((tx) => listPeople(tx, hr, propertyId));
    expect(again).toHaveLength(4);
  });

  it("adds a person without a login and hides salaries from non-payroll staff", async () => {
    const depts = await inTenant((tx) => listDepartments(tx, T));
    expect(depts.map((d) => d.name)).toContain("Housekeeping");
    const hk = depts.find((d) => d.name === "Housekeeping")!;
    const imran = await inTenant((tx) =>
      createPerson(tx, hr, {
        name: "Imran Hasan",
        departmentId: hk.id,
        designation: "Room attendant",
        joinedOn: D(-60),
        salary: { basis: "monthly", basePaisa: 1_800_000 },
      }),
    );
    expect(imran).toMatchObject({ employeeCode: "EMP005", userId: null, role: null });
    expect(imran.salary).toEqual({ basis: "monthly", basePaisa: 1_800_000 });
    ids.imran = imran.id;
    const seen = await inTenant((tx) => listPeople(tx, clerk, propertyId, { q: "imran" }));
    expect(seen).toHaveLength(1);
    expect(seen[0]!.salary).toBeNull();
    await expectCode(
      inTenant((tx) =>
        updatePerson(tx, clerk, imran.id, { salary: { basis: "monthly", basePaisa: 1 } }),
      ),
      "role_refused",
    );
    const listed = await inTenant((tx) => listDepartments(tx, T));
    expect(listed.find((d) => d.id === hk.id)!.headcount).toBe(1);
  });

  it("refuses a duplicate department and stale versions", async () => {
    await inTenant((tx) => createDepartment(tx, hr, { name: "Security" }));
    await expectCode(
      inTenant((tx) => createDepartment(tx, hr, { name: "security" })),
      "duplicate",
    );
    await expectCode(
      inTenant((tx) => updatePerson(tx, hr, ids.imran!, { notes: "x", expectedVersion: 99 })),
      "stale_version",
    );
  });

  it("changes roles but not your own, and only the owner touches the owner role", async () => {
    await expectCode(
      inTenant((tx) => changeRole(tx, hr, ids[HR]!, "manager")),
      "role_refused",
    );
    await expectCode(
      inTenant((tx) => changeRole(tx, hr, ids[MITU]!, "owner")),
      "role_refused",
    );
    await expectCode(
      inTenant((tx) => changeRole(tx, hr, ids[OWNER]!, "manager")),
      "role_refused",
    );
    await expectCode(
      inTenant((tx) => changeRole(tx, hr, ids.imran!, "waiter")),
      "invalid_request",
    );
    const r = await inTenant((tx) => changeRole(tx, hr, ids[MITU]!, "maintenance"));
    expect(r).toEqual({ before: "housekeeping", after: "maintenance" });
    await inTenant((tx) => changeRole(tx, boss, ids[MITU]!, "housekeeping"));
    const roles = await inTenant((tx) => listRolesWithMembers(tx, T));
    expect(roles.find((x) => x.key === "housekeeping")!.members.map((m) => m.name)).toEqual([
      "Mitu Islam",
    ]);
  });

  it("is invisible to another tenant", async () => {
    const other = await withTenant(
      { tenantId: OTHER, userId: HR },
      (tx) => tx.select().from(s.staffProfiles),
      app.db,
    );
    expect(other).toHaveLength(0);
  });
});

describe("Easy / Full HR", () => {
  it("needs the plan feature for Full HR", async () => {
    await expectCode(
      inTenant((tx) => setHrMode(tx, { ...hr, fullHrFeature: false }, propertyId, "full")),
      "full_hr_locked",
    );
    await expectCode(
      inTenant((tx) => getWeekSchedule(tx, hr, propertyId)),
      "full_hr_off",
    );
    const r = await inTenant((tx) => setHrMode(tx, hr, propertyId, "full"));
    expect(r).toEqual({ before: "easy", after: "full" });
  });
});

describe("attendance", () => {
  let morning = "";
  it("marks today with late and checkout-pending remarks", async () => {
    const shift = await inTenant((tx) =>
      createShift(tx, hr, propertyId, { name: "Day", startTime: "08:00", endTime: "16:00" }),
    );
    morning = shift.id;
    // Nobody is off today whatever weekday it is.
    for (const id of Object.values(ids)) {
      await inTenant((tx) =>
        updatePerson(tx, hr, id, { defaultShiftId: morning, weeklyOff: [], joinedOn: D(-60) }),
      );
    }
    const res = await inTenant((tx) =>
      markAttendance(tx, hr, propertyId, {
        date: TODAY,
        entries: [
          { staffId: ids.imran!, status: "present", checkIn: "08:00" },
          { staffId: ids[MITU]!, status: "present", checkIn: "08:12" },
          { staffId: ids[MANAGER]!, status: "absent", checkIn: "08:00" },
        ],
      }),
    );
    expect(res.marked).toHaveLength(3);
    const day = await inTenant((tx) => getAttendanceDay(tx, hr, propertyId));
    expect(day.summary).toEqual({
      active: 5,
      present: 2,
      leave: 0,
      absent: 1,
      notMarked: 2,
      off: 0,
    });
    const mitu = day.rows.find((r) => r.staff.id === ids[MITU])!;
    expect(mitu.checkIn).toBe("08:12");
    expect(mitu.remarks).toEqual([{ kind: "late", minutes: 12 }, { kind: "checkout_pending" }]);
    const mgr = day.rows.find((r) => r.staff.id === ids[MANAGER])!;
    expect(mgr.checkIn).toBeNull();
  });

  it("marks everyone not marked as present", async () => {
    const r = await inTenant((tx) => markAllNotMarked(tx, hr, propertyId, { date: TODAY }));
    expect(r.marked).toHaveLength(2);
    const day = await inTenant((tx) => getAttendanceDay(tx, hr, propertyId, { q: "EMP00" }));
    expect(day.summary.notMarked).toBe(0);
    expect(day.rows).toHaveLength(5);
  });

  it("re-marks today but needs a correction for a marked past day", async () => {
    await inTenant((tx) =>
      markAttendance(tx, hr, propertyId, {
        date: TODAY,
        entries: [{ staffId: ids[MITU]!, status: "present", checkIn: "08:12", checkOut: "16:05" }],
      }),
    );
    const first = await inTenant((tx) =>
      markAttendance(tx, hr, propertyId, {
        date: D(-1),
        entries: [{ staffId: ids.imran!, status: "absent" }],
      }),
    );
    expect(first.marked).toHaveLength(1);
    const again = await inTenant((tx) =>
      markAttendance(tx, hr, propertyId, {
        date: D(-1),
        entries: [{ staffId: ids.imran!, status: "present", checkIn: "08:00" }],
      }),
    );
    expect(again.skipped).toEqual([{ staffId: ids.imran, reason: "correction_required" }]);
    const future = await inTenant((tx) =>
      markAttendance(tx, hr, propertyId, {
        date: D(1),
        entries: [{ staffId: ids.imran!, status: "present" }],
      }),
    );
    expect(future.skipped[0]!.reason).toBe("future_date");
    const yday = await inTenant((tx) => getAttendanceDay(tx, hr, propertyId, { date: D(-1) }));
    expect(yday.rows.find((r) => r.staff.id === ids.imran)!.edit).toBe("correction");
  });

  it("approves a correction and marks the day corrected", async () => {
    const c = await inTenant((tx) =>
      requestCorrection(tx, hr, propertyId, {
        staffId: ids.imran!,
        date: D(-1),
        status: "present",
        checkIn: "08:20",
        checkOut: "16:00",
        reason: "Forgot to sign in, was at the desk",
      }),
    );
    await expectCode(
      inTenant((tx) =>
        requestCorrection(tx, hr, propertyId, {
          staffId: ids.imran!,
          date: D(-1),
          status: "absent",
          reason: "again",
        }),
      ),
      "duplicate",
    );
    await expectCode(
      inTenant((tx) => decideCorrection(tx, hr, propertyId, c.id, { approve: true })),
      "own_request",
    );
    const listed = await inTenant((tx) => listCorrections(tx, hr, propertyId));
    expect(listed[0]).toMatchObject({
      before: { status: "absent", checkIn: null, checkOut: null },
      requested: { status: "present", checkIn: "08:20", checkOut: "16:00" },
    });
    await inTenant((tx) => decideCorrection(tx, manager, propertyId, c.id, { approve: true }));
    await expectCode(
      inTenant((tx) => decideCorrection(tx, manager, propertyId, c.id, { approve: false })),
      "already_decided",
    );
    const yday = await inTenant((tx) => getAttendanceDay(tx, hr, propertyId, { date: D(-1) }));
    const row = yday.rows.find((r) => r.staff.id === ids.imran)!;
    expect(row).toMatchObject({ state: "present", checkIn: "08:20", checkOut: "16:00" });
    expect(row.remarks).toEqual([{ kind: "late", minutes: 20 }, { kind: "corrected" }]);
  });

  it("rejects a correction without touching the day", async () => {
    const c = await inTenant((tx) =>
      requestCorrection(tx, manager, propertyId, {
        staffId: ids[MITU]!,
        date: TODAY,
        status: "half_day",
        reason: "Left at noon",
      }),
    );
    const r = await inTenant((tx) =>
      decideCorrection(tx, boss, propertyId, c.id, { approve: false, note: "She stayed" }),
    );
    expect(r.after.status).toBe("rejected");
    const day = await inTenant((tx) => getAttendanceDay(tx, hr, propertyId));
    expect(day.rows.find((r) => r.staff.id === ids[MITU])!.state).toBe("present");
  });

  it("refuses attendance writes into another tenant", async () => {
    await expect(
      withTenant(
        { tenantId: OTHER, userId: HR },
        (tx) =>
          tx.insert(s.attendanceRecords).values({
            tenantId: T,
            propertyId,
            staffId: ids.imran!,
            workDate: TODAY,
            status: "present",
          }),
        app.db,
      ),
    ).rejects.toThrow();
  });
});

describe("schedule", () => {
  it("shows the week with default shifts and takes overrides", async () => {
    const week = await inTenant((tx) => getWeekSchedule(tx, hr, propertyId, TODAY));
    expect(week.weekStart).toBe(weekStartOf(TODAY));
    expect(week.dates).toHaveLength(7);
    const night = await inTenant((tx) =>
      createShift(tx, hr, propertyId, { name: "Late night", startTime: "22:00", endTime: "06:00" }),
    );
    await inTenant((tx) =>
      setSchedule(tx, hr, propertyId, [
        { staffId: ids.imran!, date: D(1), value: { kind: "shift", shiftId: night.id } },
        { staffId: ids[MITU]!, date: D(1), value: { kind: "off" } },
      ]),
    );
    const next = await inTenant((tx) => getWeekSchedule(tx, hr, propertyId, D(1)));
    const imran = next.rows.find((r) => r.staff.id === ids.imran)!;
    const cell = imran.cells.find((c) => c?.date === D(1))!;
    expect(cell).toMatchObject({ shiftId: night.id, off: false, explicit: true });
    const mitu = next.rows.find((r) => r.staff.id === ids[MITU])!;
    expect(mitu.cells.find((c) => c?.date === D(1))).toMatchObject({ off: true, explicit: true });
    await expectCode(
      inTenant((tx) =>
        setSchedule(tx, hr, propertyId, [
          { staffId: ids.imran!, date: D(-1), value: { kind: "off" } },
        ]),
      ),
      "invalid_request",
    );
  });

  it("copies a week forward without overwriting", async () => {
    const r = await inTenant((tx) => copyWeek(tx, hr, propertyId, D(1)));
    expect(r.copied).toBe(2);
    const again = await inTenant((tx) => copyWeek(tx, hr, propertyId, D(1)));
    expect(again.copied).toBe(0);
    await inTenant((tx) =>
      setSchedule(tx, hr, propertyId, [
        { staffId: ids.imran!, date: D(1), value: { kind: "default" } },
      ]),
    );
    const week = await inTenant((tx) => getWeekSchedule(tx, hr, propertyId, D(1)));
    const cell = week.rows
      .find((x) => x.staff.id === ids.imran)!
      .cells.find((c) => c?.date === D(1));
    expect(cell).toMatchObject({ explicit: false });
  });
});

describe("leave", () => {
  let casual = "";
  let unpaid = "";
  it("lists default leave types and balances", async () => {
    const o = await inTenant((tx) => getLeaveOverview(tx, hr, propertyId));
    casual = o.types.find((t) => t.code === "casual")!.id;
    unpaid = o.types.find((t) => t.code === "unpaid")!.id;
    expect(o.types.map((t) => t.code)).toEqual(["casual", "sick", "earned", "unpaid"]);
    const b = o.balances.find((x) => x.staff.id === ids.imran)!.balances;
    expect(b.find((x) => x.leaveTypeId === casual)).toMatchObject({ entitled: 10, remaining: 10 });
  });

  it("requests, refuses overlaps and over-balance, approves", async () => {
    const req = await inTenant((tx) =>
      requestLeave(tx, hr, propertyId, {
        staffId: ids[MITU]!,
        leaveTypeId: casual,
        startDate: D(3),
        endDate: D(4),
        reason: "Family wedding",
      }),
    );
    expect(req.days).toBe(2);
    await expectCode(
      inTenant((tx) =>
        requestLeave(tx, hr, propertyId, {
          staffId: ids[MITU]!,
          leaveTypeId: unpaid,
          startDate: D(4),
          endDate: D(5),
        }),
      ),
      "leave_overlap",
    );
    await expectCode(
      inTenant((tx) =>
        requestLeave(tx, hr, propertyId, {
          staffId: ids[MITU]!,
          leaveTypeId: casual,
          // More than a whole year's allowance: late in December this starts in the new year.
          startDate: D(10),
          endDate: D(28), // more than a full year of casual leave, so it fails across New Year too
        }),
      ),
      "insufficient_balance",
    );
    await expectCode(
      inTenant((tx) => decideLeave(tx, hr, propertyId, req.id, { approve: true })),
      "own_request",
    );
    await inTenant((tx) => decideLeave(tx, manager, propertyId, req.id, { approve: true }));
    const day = await inTenant((tx) => getAttendanceDay(tx, hr, propertyId, { date: D(3) }));
    const row = day.rows.find((r) => r.staff.id === ids[MITU])!;
    expect(row).toMatchObject({ state: "leave", leaveType: "Casual leave" });
    expect(row.remarks).toEqual([{ kind: "approved_leave" }]);
    // The overview covers one calendar year; in late December this leave falls in the next.
    const year = Number(D(3).slice(0, 4));
    const o = await inTenant((tx) =>
      getLeaveOverview(tx, hr, propertyId, { status: "approved", year }),
    );
    expect(o.requests).toHaveLength(1);
    const b = o.balances.find((x) => x.staff.id === ids[MITU])!.balances;
    expect(b.find((x) => x.leaveTypeId === casual)).toMatchObject({ used: 2, remaining: 8 });
    const overview = await inTenant((tx) => getStaffOverview(tx, hr, propertyId));
    expect(overview.upcomingLeave.map((u) => u.name)).toContain("Mitu Islam");
  });

  it("turns an absent day into leave when leave is approved after the fact", async () => {
    await inTenant((tx) =>
      markAttendance(tx, hr, propertyId, {
        date: D(-3),
        entries: [{ staffId: ids[MANAGER]!, status: "absent" }],
      }),
    );
    const req = await inTenant((tx) =>
      requestLeave(tx, hr, propertyId, {
        staffId: ids[MANAGER]!,
        leaveTypeId: unpaid,
        startDate: D(-3),
        endDate: D(-3),
      }),
    );
    await inTenant((tx) => decideLeave(tx, boss, propertyId, req.id, { approve: true }));
    const day = await inTenant((tx) => getAttendanceDay(tx, hr, propertyId, { date: D(-3) }));
    expect(day.rows.find((r) => r.staff.id === ids[MANAGER])!.state).toBe("leave");
    await expectCode(
      inTenant((tx) => cancelLeave(tx, hr, propertyId, req.id)),
      "already_decided",
    );
  });

  it("cancels a pending request", async () => {
    const req = await inTenant((tx) =>
      requestLeave(tx, clerk, propertyId, {
        staffId: ids.imran!,
        leaveTypeId: unpaid,
        startDate: D(20),
        endDate: D(20),
      }),
    );
    const r = await inTenant((tx) => cancelLeave(tx, clerk, propertyId, req.id));
    expect(r.after.status).toBe("cancelled");
  });
});

describe("payroll and history", () => {
  it("builds a month and refuses non-payroll staff", async () => {
    await inTenant((tx) =>
      updatePerson(tx, hr, ids[MITU]!, { salary: { basis: "daily", basePaisa: 80_000 } }),
    );
    const month = monthOf(TODAY);
    const p = await inTenant((tx) => payrollMonth(tx, hr, propertyId, month));
    const mitu = p.rows.find((r) => r.staffId === ids[MITU])!;
    expect(mitu.present).toBeGreaterThanOrEqual(1);
    expect(mitu.lateDays).toBe(1);
    expect(mitu.grossPaisa).toBe(80_000 * mitu.present);
    expect(p.totalPaisa).toBe(p.rows.reduce((sum, r) => sum + r.grossPaisa, 0));
    await expectCode(
      inTenant((tx) => payrollMonth(tx, clerk, propertyId, month)),
      "role_refused",
    );
    const h = await inTenant((tx) => attendanceHistory(tx, hr, propertyId, month));
    const row = h.rows.find((r) => r.staff.id === ids[MITU])!;
    expect(row.days[h.dates.indexOf(TODAY)]).toBe("present");
    expect(row.totals.lateDays).toBe(1);
  });
});
