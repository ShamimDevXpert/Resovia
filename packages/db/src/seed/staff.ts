import { addDays, todayIn } from "@resovia/core/rates";
import type { Tx } from "../client";
import type { StaffActor } from "../staff/context";
import { setHrMode } from "../staff/context";
import { listDepartments } from "../staff/departments";
import { listLeaveTypes, decideLeave, requestLeave } from "../staff/leave";
import { createPerson, listPeople, updatePerson } from "../staff/people";
import { ensureShifts } from "../staff/schedule";
import { loadShifts } from "../staff/roster";
import { markAttendance, requestCorrection, type MarkEntry } from "../staff/attendance";

/** Who does what at Azure Bay: department, designation, shift and monthly salary (Taka). */
const PLAN: Record<
  string,
  { dept: string; title: string; shift: string; salary: number; off?: number }
> = {
  "Rafiq Chowdhury": {
    dept: "Administration",
    title: "Managing director",
    shift: "Morning",
    salary: 0,
  },
  "Nusrat Karim": {
    dept: "Administration",
    title: "General manager",
    shift: "Morning",
    salary: 85_000,
  },
  "Rahim Uddin": {
    dept: "Front office",
    title: "Front desk officer",
    shift: "Morning",
    salary: 28_000,
  },
  "Mitu Islam": { dept: "Housekeeping", title: "Room attendant", shift: "Morning", salary: 16_000 },
  "Habib Rahman": {
    dept: "Maintenance",
    title: "Technician",
    shift: "Morning",
    salary: 22_000,
    off: 6,
  },
  "Shirin Akter": {
    dept: "Food & beverage",
    title: "Restaurant manager",
    shift: "Evening",
    salary: 45_000,
  },
  "Farhan Ali": {
    dept: "Food & beverage",
    title: "Waiter",
    shift: "Evening",
    salary: 15_000,
    off: 6,
  },
  "Kamal Hossain": { dept: "Kitchen", title: "Cook", shift: "Evening", salary: 24_000 },
  "Sadia Noor": { dept: "Front office", title: "Cashier", shift: "Morning", salary: 20_000 },
  "Ayesha Rahman": {
    dept: "Administration",
    title: "Accountant",
    shift: "Morning",
    salary: 35_000,
  },
  "Imran Hasan": { dept: "Administration", title: "HR officer", shift: "Morning", salary: 32_000 },
  "Rakib Hossain": {
    dept: "Housekeeping",
    title: "Room attendant",
    shift: "Morning",
    salary: 15_000,
    off: 6,
  },
};

/**
 * Azure Bay's team in Full HR: departments, shifts, salaries, two staff without
 * a login, this month's attendance up to yesterday, and today's board with a
 * late arrival, an absence, approved leave, people not yet marked, a pending
 * correction and a pending leave request.
 */
export async function seedStaff(
  tx: Tx,
  ids: { tenantId: string; propertyId: string; hrUserId: string; managerUserId: string },
) {
  const hr: StaffActor = {
    tenantId: ids.tenantId,
    userId: ids.hrUserId,
    canApprove: true,
    canPayroll: true,
    isOwner: false,
    fullHrFeature: true,
  };
  const manager: StaffActor = { ...hr, userId: ids.managerUserId };
  const p = ids.propertyId;
  const today = todayIn("Asia/Dhaka");

  await setHrMode(tx, hr, p, "full");
  await ensureShifts(tx, ids.tenantId, p);
  const shifts = new Map((await loadShifts(tx, p)).map((s) => [s.name, s.id]));
  const depts = new Map((await listDepartments(tx, ids.tenantId)).map((d) => [d.name, d.id]));

  for (const person of await listPeople(tx, hr, p)) {
    const plan = PLAN[person.name];
    if (!plan) continue;
    await updatePerson(tx, hr, person.id, {
      departmentId: depts.get(plan.dept) ?? null,
      designation: plan.title,
      defaultShiftId: shifts.get(plan.shift) ?? null,
      joinedOn: addDays(today, -400),
      weeklyOff: [plan.off ?? 5],
      salary: { basis: "monthly", basePaisa: plan.salary * 100 },
    });
  }
  await createPerson(tx, hr, {
    name: "Nasir Uddin",
    designation: "Security guard",
    departmentId: depts.get("Administration") ?? null,
    defaultShiftId: shifts.get("Night") ?? null,
    joinedOn: addDays(today, -200),
    employmentType: "contract",
    weeklyOff: [3],
    salary: { basis: "monthly", basePaisa: 14_000_00 },
  });
  await createPerson(tx, hr, {
    name: "Rumana Begum",
    designation: "Laundry attendant",
    departmentId: depts.get("Housekeeping") ?? null,
    defaultShiftId: shifts.get("Morning") ?? null,
    joinedOn: addDays(today, -90),
    employmentType: "daily",
    weeklyOff: [5],
    salary: { basis: "daily", basePaisa: 700_00 },
  });

  const people = await listPeople(tx, hr, p);
  const byName = (n: string) => people.find((x) => x.name === n)!;
  const working = people.filter((x) => x.role !== "owner");

  // This month up to yesterday (at most 10 days back): mostly on time, now and then late or absent.
  const monthStart = `${today.slice(0, 7)}-01`;
  for (let back = 10; back >= 1; back--) {
    const date = addDays(today, -back);
    if (date < monthStart) continue;
    const entries: MarkEntry[] = working.map((x, i) => {
      const roll = (i * 7 + back * 3) % 23;
      if (roll === 0) return { staffId: x.id, status: "absent" };
      const evening = PLAN[x.name]?.shift === "Evening";
      const night = x.name === "Nasir Uddin";
      const start = night ? 0 : evening ? 16 : 8;
      const late = roll === 5 ? 25 : roll % 4;
      const hh = String(start).padStart(2, "0");
      const end = String((start + 8) % 24).padStart(2, "0");
      return {
        staffId: x.id,
        status: roll === 9 ? "half_day" : "present",
        checkIn: `${hh}:${String(late).padStart(2, "0")}`,
        checkOut: roll === 9 ? `${String(start + 4).padStart(2, "0")}:00` : `${end}:05`,
      };
    });
    await markAttendance(tx, hr, p, { date, entries, source: "bulk" });
  }

  // Ayesha is on approved casual leave today and tomorrow.
  const types = new Map((await listLeaveTypes(tx, ids.tenantId)).map((t) => [t.code, t.id]));
  const leave = await requestLeave(tx, hr, p, {
    staffId: byName("Ayesha Rahman").id,
    leaveTypeId: types.get("casual")!,
    startDate: today,
    endDate: addDays(today, 1),
    reason: "Family visit in Chattogram",
  });
  await decideLeave(tx, manager, p, leave.id, { approve: true });
  // Farhan asked for sick leave next week; it waits for a manager.
  await requestLeave(tx, hr, p, {
    staffId: byName("Farhan Ali").id,
    leaveTypeId: types.get("sick")!,
    startDate: addDays(today, 7),
    endDate: addDays(today, 8),
    reason: "Dental surgery",
  });

  // Today's board: on time, late 12m, absent, and a few not marked yet.
  await markAttendance(tx, hr, p, {
    date: today,
    entries: [
      { staffId: byName("Imran Hasan").id, status: "present", checkIn: "08:00" },
      { staffId: byName("Rahim Uddin").id, status: "present", checkIn: "08:12" },
      { staffId: byName("Nusrat Karim").id, status: "present", checkIn: "07:55" },
      { staffId: byName("Mitu Islam").id, status: "present", checkIn: "08:03" },
      { staffId: byName("Sadia Noor").id, status: "present", checkIn: "08:09" },
      { staffId: byName("Rumana Begum").id, status: "absent", note: "No call, no show" },
      { staffId: byName("Nasir Uddin").id, status: "present", checkIn: "00:02", checkOut: "08:00" },
    ],
  });

  // Kamal says he was in yesterday though marked absent; a correction waits for HR.
  const yesterday = addDays(today, -1);
  if (yesterday >= monthStart) {
    await markAttendance(tx, hr, p, {
      date: yesterday,
      entries: [{ staffId: byName("Kamal Hossain").id, status: "absent" }],
    });
  }
  await requestCorrection(tx, manager, p, {
    staffId: byName("Kamal Hossain").id,
    date: yesterday,
    status: "present",
    checkIn: "16:05",
    checkOut: "00:10",
    reason: "Was in the kitchen all evening; forgot to sign the register.",
  });
}
