import { addDays, type IsoDate } from "@resovia/core/rates";
import {
  employedOn,
  isMonth,
  monthRange,
  payrollLine,
  summarizeDay,
  type DaySummary,
  type PayrollRow,
} from "@resovia/core/staff";
import { and, count, eq } from "drizzle-orm";
import type { Tx } from "../client";
import { attendanceCorrections, leaveRequests } from "../schema/staff";
import { hrContext, requireFullHr, StaffError, type HrContext, type StaffActor } from "./context";
import { datesBetween, employedPeople, loadRoster } from "./roster";

export type PayrollPreview = {
  month: string;
  from: IsoDate;
  to: IsoDate;
  days: number;
  /** Days after today are not counted yet. */
  complete: boolean;
  rows: (PayrollRow & { staffId: string })[];
  totalPaisa: number;
};

/**
 * Payroll for a month: attendance, leave and days off per person, and gross pay
 * from their base salary. Only days up to today count; days nobody marked are unpaid.
 */
export const payrollMonth = async (
  tx: Tx,
  actor: StaffActor,
  propertyId: string,
  month: string,
): Promise<PayrollPreview> => {
  if (!actor.canPayroll) throw new StaffError("role_refused", "You cannot see payroll.");
  if (!isMonth(month)) throw new StaffError("invalid_request", "Use a YYYY-MM month.");
  const ctx = await hrContext(tx, actor, propertyId);
  requireFullHr(ctx);
  const { from, to, days } = monthRange(month);
  const roster = await loadRoster(tx, ctx, actor.tenantId, from, to);
  const dates = datesBetween(from, to).filter((d) => d <= ctx.today);
  const rows = roster.people
    .filter((p) => dates.some((d) => employedOn(d, p)))
    .map((p) => {
      const line = payrollLine({
        daysInPeriod: days,
        basePaisa: p.basePaisa,
        basis: p.salaryBasis,
        days: dates
          .filter((d) => employedOn(d, p))
          .map((d) => {
            const r = roster.day(p, d);
            return { state: r.state, paidLeave: r.paidLeave, lateMinutes: r.lateMinutes };
          }),
      });
      return {
        ...line,
        staffId: p.id,
        employeeCode: p.employeeCode,
        name: p.name,
        department: p.department?.name ?? null,
        designation: p.designation,
      };
    });
  return {
    month,
    from,
    to,
    days,
    complete: to <= ctx.today,
    rows,
    totalPaisa: rows.reduce((s, r) => s + r.grossPaisa, 0),
  };
};

export type StaffOverview = {
  today: IsoDate;
  timeZone: string;
  mode: HrContext["effectiveMode"];
  storedMode: HrContext["mode"];
  headcount: number;
  withLogin: number;
  summary: DaySummary;
  departments: { name: string; headcount: number; present: number }[];
  late: { id: string; name: string; employeeCode: string; minutes: number }[];
  onLeave: {
    id: string;
    name: string;
    employeeCode: string;
    until: IsoDate | null;
    type: string | null;
  }[];
  upcomingLeave: { id: string; name: string; startDate: IsoDate; endDate: IsoDate; type: string }[];
  pending: { corrections: number; leave: number };
};

/** The Overview tab. */
export const getStaffOverview = async (
  tx: Tx,
  actor: StaffActor,
  propertyId: string,
): Promise<StaffOverview> => {
  const ctx = await hrContext(tx, actor, propertyId);
  const horizon = addDays(ctx.today, 14);
  const roster = await loadRoster(tx, ctx, actor.tenantId, ctx.today, horizon);
  const people = employedPeople(roster.people, ctx.today);
  const days = people.map((p) => ({ p, d: roster.day(p, ctx.today) }));

  const depts = new Map<string, { name: string; headcount: number; present: number }>();
  for (const { p, d } of days) {
    const name = p.department?.name ?? "—";
    const row = depts.get(name) ?? { name, headcount: 0, present: 0 };
    row.headcount += 1;
    if (d.state === "present" || d.state === "half_day") row.present += 1;
    depts.set(name, row);
  }

  const upcoming: StaffOverview["upcomingLeave"] = [];
  for (const p of roster.people) {
    const seen = new Set<string>();
    for (let i = 1; i <= 14; i++) {
      const d = roster.day(p, addDays(ctx.today, i));
      if (d.leave && !seen.has(d.leave.id) && d.leave.startDate > ctx.today) {
        seen.add(d.leave.id);
        upcoming.push({
          id: p.id,
          name: p.name,
          startDate: d.leave.startDate,
          endDate: d.leave.endDate,
          type: d.leave.typeName,
        });
      }
    }
  }
  upcoming.sort((a, b) => a.startDate.localeCompare(b.startDate));

  const pending = await pendingApprovals(tx, propertyId, ctx.effectiveMode === "full");

  return {
    today: ctx.today,
    timeZone: ctx.timeZone,
    mode: ctx.effectiveMode,
    storedMode: ctx.mode,
    headcount: people.length,
    withLogin: people.filter((p) => p.userId).length,
    summary: summarizeDay(days.map((x) => x.d.state)),
    departments: [...depts.values()].sort((a, b) => b.headcount - a.headcount),
    late: days
      .filter((x) => x.d.lateMinutes > 0)
      .map((x) => ({
        id: x.p.id,
        name: x.p.name,
        employeeCode: x.p.employeeCode,
        minutes: x.d.lateMinutes,
      }))
      .sort((a, b) => b.minutes - a.minutes),
    onLeave: days
      .filter((x) => x.d.state === "leave")
      .map((x) => ({
        id: x.p.id,
        name: x.p.name,
        employeeCode: x.p.employeeCode,
        until: x.d.leave?.endDate ?? null,
        type: x.d.leave?.typeName ?? null,
      })),
    upcomingLeave: upcoming.slice(0, 10),
    pending,
  };
};

/** Open corrections and (in Full HR) leave requests waiting for an approver. */
export const pendingApprovals = async (tx: Tx, propertyId: string, full: boolean) => {
  const [corrections] = await tx
    .select({ n: count() })
    .from(attendanceCorrections)
    .where(
      and(
        eq(attendanceCorrections.propertyId, propertyId),
        eq(attendanceCorrections.status, "pending"),
      ),
    );
  const [leave] = full
    ? await tx
        .select({ n: count() })
        .from(leaveRequests)
        .where(and(eq(leaveRequests.propertyId, propertyId), eq(leaveRequests.status, "pending")))
    : [{ n: 0 }];
  return { corrections: corrections?.n ?? 0, leave: leave?.n ?? 0 };
};
