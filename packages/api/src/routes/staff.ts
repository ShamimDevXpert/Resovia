import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { cheapestPlanFor, ROLE_KEYS } from "@resovia/core";
import { isIsoDate } from "@resovia/core/rates";
import {
  ATTENDANCE_STATUSES,
  CORRECTION_STATUSES,
  EMPLOYMENT_TYPES,
  HR_MODES,
  isClock,
  isMonth,
  LEAVE_STATUSES,
  payrollCsv,
  SALARY_BASES,
  STAFF_STATUSES,
} from "@resovia/core/staff";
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
  enqueuePush,
  membersWithPermission,
  staffDisplayName,
  getAttendanceDay,
  getLeaveOverview,
  getPerson,
  getStaffOverview,
  getWeekSchedule,
  hrContext,
  listCorrections,
  listDepartments,
  listLeaveTypes,
  listPeople,
  listRolesWithMembers,
  listShifts,
  markAllNotMarked,
  markAttendance,
  payrollMonth,
  pendingApprovals,
  requestCorrection,
  requestLeave,
  setHrMode,
  setSchedule,
  StaffError,
  updateDepartment,
  updatePerson,
  updateShift,
  type StaffActor,
} from "@resovia/db";
import type { Context } from "hono";
import { ApiError } from "../lib/errors";
import { moduleGuard } from "../lib/module-guard";
import { deliverPushSoon } from "../lib/push";
import type { AppEnv } from "../types";
import { errorResponses } from "./schemas";

/* ---------- schemas ---------- */

const IsoDate = z
  .string()
  .refine(isIsoDate, "Use a YYYY-MM-DD date")
  .openapi({ example: "2026-11-04" });
const Month = z.string().refine(isMonth, "Use a YYYY-MM month").openapi({ example: "2026-11" });
const Clock = z.string().refine(isClock, "Use HH:MM (24-hour)").openapi({ example: "08:00" });
const pathParam = (name: string) => z.uuid().openapi({ param: { name, in: "path" } });
const PropertyParams = z.object({ propertyId: pathParam("propertyId") });
const StaffParams = PropertyParams.extend({ staffId: pathParam("staffId") });
const DepartmentParams = PropertyParams.extend({ departmentId: pathParam("departmentId") });
const ShiftParams = PropertyParams.extend({ shiftId: pathParam("shiftId") });
const CorrectionParams = PropertyParams.extend({ correctionId: pathParam("correctionId") });
const LeaveParams = PropertyParams.extend({ leaveId: pathParam("leaveId") });

const View = (name: string) => z.any().openapi(name);
const ok = <T extends z.ZodType>(schema: T, description = "OK") => ({
  content: { "application/json": { schema } },
  description,
});
const body = <T extends z.ZodType>(schema: T) => ({
  body: { content: { "application/json": { schema } }, required: true },
});
const ExpectedVersion = z.number().int().min(1).optional();
const Status = z.enum(ATTENDANCE_STATUSES);
const text = (max: number) => z.string().trim().max(max);

const PersonBody = z.object({
  name: text(120).min(1),
  phone: text(30).nullish(),
  departmentId: z.uuid().nullish(),
  designation: text(80).nullish(),
  propertyId: z.uuid().nullish(),
  employmentType: z.enum(EMPLOYMENT_TYPES).optional(),
  joinedOn: IsoDate.nullish(),
  leftOn: IsoDate.nullish(),
  status: z.enum(STAFF_STATUSES).optional(),
  defaultShiftId: z.uuid().nullish(),
  weeklyOff: z.array(z.number().int().min(0).max(6)).max(7).optional(),
  salary: z
    .object({
      basis: z.enum(SALARY_BASES),
      basePaisa: z.number().int().min(0).max(1_000_000_000),
    })
    .nullish(),
  notes: text(500).nullish(),
});

/* ---------- errors ---------- */

const STATUS_FOR: Record<StaffError["code"], 402 | 403 | 404 | 409 | 422> = {
  not_found: 404,
  invalid_request: 422,
  stale_version: 409,
  full_hr_off: 409,
  full_hr_locked: 402,
  correction_required: 409,
  future_date: 422,
  already_decided: 409,
  own_request: 403,
  leave_overlap: 409,
  insufficient_balance: 422,
  role_refused: 403,
  duplicate: 409,
  self_check_in_off: 403,
  no_profile: 404,
  location_required: 422,
  outside_fence: 403,
  already_checked_in: 409,
  not_checked_in: 409,
  day_marked: 409,
};

const run = async <T>(fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof StaffError) {
      const details =
        err.code === "full_hr_locked"
          ? { feature: "hr_full", requiredPlan: cheapestPlanFor("hr_full") }
          : err.details;
      throw new ApiError(STATUS_FOR[err.code], err.code, err.message, details);
    }
    throw err;
  }
};

/* ---------- router ---------- */

export const staff = new OpenAPIHono<AppEnv>();

const P = "/properties/:propertyId/staff";
const use = (guard: ReturnType<typeof moduleGuard>, paths: string[]) => {
  for (const path of paths) staff.use(`${P}${path}`, ...guard);
};
use(moduleGuard({ read: "staff:read", write: "staff:write", feature: "staff" }), [
  "/overview",
  "/people",
  "/people/:staffId",
  "/departments",
  "/departments/:departmentId",
  "/roles",
  "/attendance",
  "/attendance/mark",
  "/attendance/mark-all",
  "/attendance/history",
  "/attendance/corrections",
  "/shifts",
  "/shifts/:shiftId",
  "/schedule",
  "/schedule/copy",
  "/leave",
  "/leave/:leaveId/cancel",
]);
// Approvers: corrections, leave decisions and the Easy / Full HR switch.
use(moduleGuard({ read: "staff:read", write: "staff:approve", feature: "staff" }), [
  "/mode",
  "/attendance/corrections/:correctionId/decide",
  "/leave/:leaveId/decide",
]);
// Changing a login role is a member-management action.
use(moduleGuard({ read: "staff:read", write: "members:invite", feature: "staff" }), [
  "/people/:staffId/role",
]);
use(moduleGuard({ read: "staff:payroll", write: "staff:payroll", feature: "staff" }), [
  "/payroll",
  "/payroll/csv",
]);

const has = (c: Context<AppEnv>, p: string) => {
  const perms = c.get("tenant").permissions as readonly string[];
  return perms.includes("*") || perms.includes(p);
};

const actorOf = (c: Context<AppEnv>): StaffActor => {
  const t = c.get("tenant");
  return {
    tenantId: t.tenantId,
    userId: t.userId,
    canApprove: has(c, "staff:approve"),
    canPayroll: has(c, "staff:payroll"),
    isOwner: t.permissions.includes("*"),
    fullHrFeature: t.features.has("hr_full"),
  };
};

const get = <R extends { params: z.ZodObject; query?: z.ZodObject }>(
  path: string,
  summary: string,
  request: R,
  name: string,
) =>
  createRoute({
    method: "get",
    path: `/properties/{propertyId}/staff${path}`,
    tags: ["Team & HR"],
    summary,
    request,
    responses: { 200: ok(View(name)), ...errorResponses },
  });

const write = <M extends "post" | "patch" | "put", Pm extends z.ZodObject, S extends z.ZodType>(
  method: M,
  path: string,
  summary: string,
  params: Pm,
  schema: S,
) =>
  createRoute({
    method,
    path: `/properties/{propertyId}/staff${path}`,
    tags: ["Team & HR"],
    summary,
    request: { params, ...body(schema) },
    responses: {
      200: ok(View("StaffWriteResult")),
      201: ok(View("StaffCreated"), "Created"),
      ...errorResponses,
    },
  });

/* ---------- overview and settings ---------- */

staff.openapi(
  get(
    "/overview",
    "Overview: today's summary, departments, late arrivals, leave and pending approvals",
    { params: PropertyParams },
    "StaffOverview",
  ),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const data = await run(() => c.var.tx((tx) => getStaffOverview(tx, actorOf(c), propertyId)));
    return c.json(
      {
        ...data,
        fullHrInPlan: actorOf(c).fullHrFeature,
        fullHrPlan: cheapestPlanFor("hr_full"),
      },
      200,
    );
  },
);

staff.openapi(
  get(
    "/mode",
    "Easy or Full HR, whether the plan has Full HR, today, and pending approvals (for the header)",
    { params: PropertyParams },
    "HrModeState",
  ),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const actor = actorOf(c);
    const data = await run(() =>
      c.var.tx(async (tx) => {
        const ctx = await hrContext(tx, actor, propertyId);
        return {
          mode: ctx.effectiveMode,
          storedMode: ctx.mode,
          today: ctx.today,
          timeZone: ctx.timeZone,
          fullHrInPlan: actor.fullHrFeature,
          fullHrPlan: cheapestPlanFor("hr_full"),
          pending: await pendingApprovals(tx, propertyId, ctx.effectiveMode === "full"),
        };
      }),
    );
    return c.json(data, 200);
  },
);

const ModeBody = z.object({ mode: z.enum(HR_MODES) }).openapi("HrMode");
staff.openapi(
  write(
    "put",
    "/mode",
    "Switch between Easy and Full HR (Full HR needs the plan)",
    PropertyParams,
    ModeBody,
  ),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const { mode } = c.req.valid("json") as z.infer<typeof ModeBody>;
    const res = await run(() => c.var.tx((tx) => setHrMode(tx, actorOf(c), propertyId, mode)));
    c.set("audit", {
      action: "staff.mode_change",
      entity: "hr_settings",
      entityId: propertyId,
      before: { mode: res.before },
      after: { mode: res.after },
    });
    return c.json(res, 200);
  },
);

/* ---------- people ---------- */

staff.openapi(
  get(
    "/people",
    "People who work at the property, with department, login role and (for payroll staff) salary",
    {
      params: PropertyParams,
      query: z.object({
        q: z.string().max(100).optional(),
        status: z.enum([...STAFF_STATUSES, "all"]).optional(),
        departmentId: z.uuid().optional(),
      }),
    },
    "StaffPeople",
  ),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const query = c.req.valid("query");
    const actor = actorOf(c);
    const data = await run(() =>
      c.var.tx(async (tx) => ({
        people: await listPeople(tx, actor, propertyId, query),
        departments: await listDepartments(tx, actor.tenantId),
        shifts:
          (await hrContext(tx, actor, propertyId)).effectiveMode === "full"
            ? await listShifts(tx, actor, propertyId)
            : [],
      })),
    );
    return c.json(data, 200);
  },
);

staff.openapi(
  write(
    "post",
    "/people",
    "Add a person (no login needed; invite them later to give one)",
    PropertyParams,
    PersonBody.openapi("NewStaffPerson"),
  ),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const input = c.req.valid("json") as z.infer<typeof PersonBody>;
    const person = await run(() =>
      c.var.tx((tx) =>
        createPerson(tx, actorOf(c), {
          ...input,
          propertyId: input.propertyId === undefined ? propertyId : input.propertyId,
        }),
      ),
    );
    c.set("audit", {
      action: "staff.person_create",
      entity: "staff_profile",
      entityId: person.id,
      after: { ...person, salary: undefined },
    });
    return c.json(person, 201);
  },
);

staff.openapi(
  get("/people/{staffId}", "One person", { params: StaffParams }, "StaffPerson"),
  async (c) => {
    const { staffId } = c.req.valid("param");
    return c.json(await run(() => c.var.tx((tx) => getPerson(tx, actorOf(c), staffId))), 200);
  },
);

const PersonPatch = PersonBody.partial()
  .extend({ expectedVersion: ExpectedVersion })
  .openapi("StaffPersonPatch");
staff.openapi(
  write(
    "patch",
    "/people/{staffId}",
    "Edit a person, or set them inactive",
    StaffParams,
    PersonPatch,
  ),
  async (c) => {
    const { staffId } = c.req.valid("param");
    const input = c.req.valid("json") as z.infer<typeof PersonPatch>;
    const res = await run(() => c.var.tx((tx) => updatePerson(tx, actorOf(c), staffId, input)));
    c.set("audit", {
      action: "staff.person_update",
      entity: "staff_profile",
      entityId: staffId,
      before: res.before,
      after: res.after,
    });
    return c.json(res.after, 200);
  },
);

const RoleBody = z.object({ role: z.enum(ROLE_KEYS) }).openapi("StaffRoleChange");
staff.openapi(
  write("put", "/people/{staffId}/role", "Change a member's login role", StaffParams, RoleBody),
  async (c) => {
    const { staffId } = c.req.valid("param");
    const { role } = c.req.valid("json") as z.infer<typeof RoleBody>;
    const res = await run(() => c.var.tx((tx) => changeRole(tx, actorOf(c), staffId, role)));
    c.set("audit", {
      action: "staff.role_change",
      entity: "staff_profile",
      entityId: staffId,
      before: { role: res.before },
      after: { role: res.after },
    });
    return c.json(res, 200);
  },
);

/* ---------- departments and roles ---------- */

staff.openapi(
  get("/departments", "Departments with headcount", { params: PropertyParams }, "Departments"),
  async (c) => {
    const tenantId = c.get("tenant").tenantId;
    return c.json({ departments: await c.var.tx((tx) => listDepartments(tx, tenantId)) }, 200);
  },
);

const DepartmentBody = z
  .object({ name: text(80).min(1), nameBn: text(80).nullish() })
  .openapi("NewDepartment");
staff.openapi(
  write("post", "/departments", "Add a department", PropertyParams, DepartmentBody),
  async (c) => {
    const input = c.req.valid("json") as z.infer<typeof DepartmentBody>;
    const row = await run(() => c.var.tx((tx) => createDepartment(tx, actorOf(c), input)));
    c.set("audit", {
      action: "staff.department_create",
      entity: "department",
      entityId: row.id,
      after: row,
    });
    return c.json(row, 201);
  },
);

const DepartmentPatch = DepartmentBody.partial()
  .extend({
    isActive: z.boolean().optional(),
    sort: z.number().int().min(0).max(1000).optional(),
    expectedVersion: ExpectedVersion,
  })
  .openapi("DepartmentPatch");
staff.openapi(
  write(
    "patch",
    "/departments/{departmentId}",
    "Rename, reorder or retire a department",
    DepartmentParams,
    DepartmentPatch,
  ),
  async (c) => {
    const { departmentId } = c.req.valid("param");
    const input = c.req.valid("json") as z.infer<typeof DepartmentPatch>;
    const res = await run(() => c.var.tx((tx) => updateDepartment(tx, departmentId, input)));
    c.set("audit", {
      action: "staff.department_update",
      entity: "department",
      entityId: departmentId,
      before: res.before,
      after: res.after,
    });
    return c.json(res.after, 200);
  },
);

staff.openapi(
  get(
    "/roles",
    "System roles, their permissions and who holds each",
    { params: PropertyParams },
    "StaffRoles",
  ),
  async (c) => {
    const tenantId = c.get("tenant").tenantId;
    return c.json({ roles: await c.var.tx((tx) => listRolesWithMembers(tx, tenantId)) }, 200);
  },
);

/* ---------- attendance ---------- */

staff.openapi(
  get(
    "/attendance",
    "Daily attendance: summary strip and one row per person with remarks",
    {
      params: PropertyParams,
      query: z.object({ date: IsoDate.optional(), q: z.string().max(100).optional() }),
    },
    "AttendanceDay",
  ),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const query = c.req.valid("query");
    return c.json(
      await run(() => c.var.tx((tx) => getAttendanceDay(tx, actorOf(c), propertyId, query))),
      200,
    );
  },
);

const MarkBody = z
  .object({
    date: IsoDate,
    entries: z
      .array(
        z.object({
          staffId: z.uuid(),
          status: Status,
          checkIn: Clock.nullish(),
          checkOut: Clock.nullish(),
          note: text(300).nullish(),
        }),
      )
      .min(1)
      .max(500),
    expectedVersion: ExpectedVersion,
  })
  .openapi("MarkAttendance");
staff.openapi(
  write(
    "post",
    "/attendance/mark",
    "Mark one or many people. A marked past day is skipped (it needs a correction).",
    PropertyParams,
    MarkBody,
  ),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const input = c.req.valid("json") as z.infer<typeof MarkBody>;
    const res = await run(() =>
      c.var.tx((tx) =>
        markAttendance(tx, actorOf(c), propertyId, {
          ...input,
          source: input.entries.length > 1 ? "bulk" : "manual",
        }),
      ),
    );
    if (input.entries.length === 1 && res.skipped.length === 1) {
      const reason = res.skipped[0]!.reason;
      throw new ApiError(
        reason === "correction_required" ? 409 : 422,
        reason,
        reason === "correction_required"
          ? "This day is already marked. Request a correction instead."
          : reason === "future_date"
            ? "Only leave or a day off can be marked ahead."
            : "This person was not employed on that day.",
      );
    }
    c.set("audit", {
      action: "staff.attendance_mark",
      entity: "attendance",
      entityId: null,
      after: { date: input.date, entries: input.entries, skipped: res.skipped },
    });
    return c.json(res, 200);
  },
);

const MarkAllBody = z
  .object({ date: IsoDate, status: Status.optional() })
  .openapi("MarkAllNotMarked");
staff.openapi(
  write(
    "post",
    "/attendance/mark-all",
    "Mark everyone still not marked (present by default)",
    PropertyParams,
    MarkAllBody,
  ),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const input = c.req.valid("json") as z.infer<typeof MarkAllBody>;
    const res = await run(() =>
      c.var.tx((tx) => markAllNotMarked(tx, actorOf(c), propertyId, input)),
    );
    c.set("audit", {
      action: "staff.attendance_mark_all",
      entity: "attendance",
      entityId: null,
      after: { date: input.date, status: input.status ?? "present", marked: res.marked.length },
    });
    return c.json(res, 200);
  },
);

staff.openapi(
  get(
    "/attendance/history",
    "A month grid of attendance per person, with totals",
    { params: PropertyParams, query: z.object({ month: Month }) },
    "AttendanceHistory",
  ),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const { month } = c.req.valid("query");
    return c.json(
      await run(() => c.var.tx((tx) => attendanceHistory(tx, actorOf(c), propertyId, month))),
      200,
    );
  },
);

staff.openapi(
  get(
    "/attendance/corrections",
    "Correction requests (pending by default)",
    {
      params: PropertyParams,
      query: z.object({ status: z.enum([...CORRECTION_STATUSES, "all"]).optional() }),
    },
    "AttendanceCorrections",
  ),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const query = c.req.valid("query");
    return c.json(
      {
        corrections: await run(() =>
          c.var.tx((tx) => listCorrections(tx, actorOf(c), propertyId, query)),
        ),
      },
      200,
    );
  },
);

const CorrectionBody = z
  .object({
    staffId: z.uuid(),
    date: IsoDate,
    status: Status,
    checkIn: Clock.nullish(),
    checkOut: Clock.nullish(),
    reason: text(500).min(1),
  })
  .openapi("NewAttendanceCorrection");
staff.openapi(
  write(
    "post",
    "/attendance/corrections",
    "Request a correction to a day's attendance",
    PropertyParams,
    CorrectionBody,
  ),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const input = c.req.valid("json") as z.infer<typeof CorrectionBody>;
    const actor = actorOf(c);
    const row = await run(() =>
      c.var.tx(async (tx) => {
        const created = await requestCorrection(tx, actor, propertyId, input);
        const approvers = await membersWithPermission(tx, propertyId, "staff:approve", {
          except: actor.userId,
        });
        const name = await staffDisplayName(tx, input.staffId);
        await enqueuePush(
          tx,
          actor.tenantId,
          approvers.map((userId) => ({
            userId,
            propertyId,
            kind: "staff_correction_requested",
            params: { name, date: input.date },
            data: { screen: "approvals", id: created.id },
          })),
        );
        return created;
      }),
    );
    deliverPushSoon(actor.tenantId);
    c.set("audit", {
      action: "staff.correction_request",
      entity: "attendance_correction",
      entityId: row.id,
      after: row,
    });
    return c.json({ id: row.id, status: row.status }, 201);
  },
);

const DecideBody = z
  .object({ approve: z.boolean(), note: text(300).nullish(), expectedVersion: ExpectedVersion })
  .openapi("Decision");
staff.openapi(
  write(
    "post",
    "/attendance/corrections/{correctionId}/decide",
    "Approve or reject a correction (not your own)",
    CorrectionParams,
    DecideBody,
  ),
  async (c) => {
    const { propertyId, correctionId } = c.req.valid("param");
    const input = c.req.valid("json") as z.infer<typeof DecideBody>;
    const res = await run(() =>
      c.var.tx((tx) => decideCorrection(tx, actorOf(c), propertyId, correctionId, input)),
    );
    c.set("audit", {
      action: input.approve ? "staff.correction_approve" : "staff.correction_reject",
      entity: "attendance_correction",
      entityId: correctionId,
      before: res.before,
      after: res.after,
    });
    return c.json({ id: correctionId, status: res.after.status }, 200);
  },
);

/* ---------- shifts and schedule (Full HR) ---------- */

staff.openapi(
  get("/shifts", "Shifts (Full HR)", { params: PropertyParams }, "Shifts"),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    return c.json(
      { shifts: await run(() => c.var.tx((tx) => listShifts(tx, actorOf(c), propertyId))) },
      200,
    );
  },
);

const ShiftBody = z
  .object({
    name: text(60).min(1),
    startTime: Clock,
    endTime: Clock,
    graceMinutes: z.number().int().min(0).max(180).optional(),
    color: z.enum(["info", "success", "warning", "accent", "neutral", "danger"]).optional(),
    isActive: z.boolean().optional(),
  })
  .openapi("NewShift");
staff.openapi(
  write("post", "/shifts", "Add a shift (Full HR)", PropertyParams, ShiftBody),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const input = c.req.valid("json") as z.infer<typeof ShiftBody>;
    const row = await run(() => c.var.tx((tx) => createShift(tx, actorOf(c), propertyId, input)));
    c.set("audit", { action: "staff.shift_create", entity: "shift", entityId: row.id, after: row });
    return c.json(row, 201);
  },
);

const ShiftPatch = ShiftBody.partial()
  .extend({ expectedVersion: ExpectedVersion })
  .openapi("ShiftPatch");
staff.openapi(
  write("patch", "/shifts/{shiftId}", "Edit or retire a shift (Full HR)", ShiftParams, ShiftPatch),
  async (c) => {
    const { propertyId, shiftId } = c.req.valid("param");
    const input = c.req.valid("json") as z.infer<typeof ShiftPatch>;
    const res = await run(() =>
      c.var.tx((tx) => updateShift(tx, actorOf(c), propertyId, shiftId, input)),
    );
    c.set("audit", {
      action: "staff.shift_update",
      entity: "shift",
      entityId: shiftId,
      before: res.before,
      after: res.after,
    });
    return c.json(res.after, 200);
  },
);

staff.openapi(
  get(
    "/schedule",
    "The weekly schedule, Saturday to Friday (Full HR)",
    { params: PropertyParams, query: z.object({ week: IsoDate.optional() }) },
    "WeekSchedule",
  ),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const { week } = c.req.valid("query");
    return c.json(
      await run(() => c.var.tx((tx) => getWeekSchedule(tx, actorOf(c), propertyId, week))),
      200,
    );
  },
);

const ScheduleBody = z
  .object({
    entries: z
      .array(
        z.object({
          staffId: z.uuid(),
          date: IsoDate,
          value: z.discriminatedUnion("kind", [
            z.object({ kind: z.literal("shift"), shiftId: z.uuid() }),
            z.object({ kind: z.literal("off") }),
            z.object({ kind: z.literal("default") }),
          ]),
        }),
      )
      .min(1)
      .max(700),
  })
  .openapi("SetSchedule");
staff.openapi(
  write(
    "put",
    "/schedule",
    "Set schedule cells: a shift, a day off, or back to default (Full HR)",
    PropertyParams,
    ScheduleBody,
  ),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const { entries } = c.req.valid("json") as z.infer<typeof ScheduleBody>;
    const res = await run(() => c.var.tx((tx) => setSchedule(tx, actorOf(c), propertyId, entries)));
    c.set("audit", {
      action: "staff.schedule_set",
      entity: "shift_schedule",
      entityId: null,
      after: { entries },
    });
    return c.json(res, 200);
  },
);

const CopyBody = z.object({ week: IsoDate }).openapi("CopyScheduleWeek");
staff.openapi(
  write(
    "post",
    "/schedule/copy",
    "Copy a week's schedule onto the next week (Full HR)",
    PropertyParams,
    CopyBody,
  ),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const { week } = c.req.valid("json") as z.infer<typeof CopyBody>;
    const res = await run(() => c.var.tx((tx) => copyWeek(tx, actorOf(c), propertyId, week)));
    c.set("audit", {
      action: "staff.schedule_copy",
      entity: "shift_schedule",
      entityId: null,
      after: { week, ...res },
    });
    return c.json(res, 200);
  },
);

/* ---------- leave (Full HR) ---------- */

staff.openapi(
  get(
    "/leave",
    "Leave requests, counts and this year's balances (Full HR)",
    {
      params: PropertyParams,
      query: z.object({
        status: z.enum([...LEAVE_STATUSES, "all"]).optional(),
        year: z.coerce.number().int().min(2000).max(2100).optional(),
      }),
    },
    "LeaveOverview",
  ),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const query = c.req.valid("query");
    return c.json(
      await run(() => c.var.tx((tx) => getLeaveOverview(tx, actorOf(c), propertyId, query))),
      200,
    );
  },
);

const LeaveBody = z
  .object({
    staffId: z.uuid(),
    leaveTypeId: z.uuid(),
    startDate: IsoDate,
    endDate: IsoDate,
    reason: text(500).nullish(),
  })
  .openapi("NewLeaveRequest");
staff.openapi(
  write("post", "/leave", "Request leave for someone (Full HR)", PropertyParams, LeaveBody),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const input = c.req.valid("json") as z.infer<typeof LeaveBody>;
    const actor = actorOf(c);
    const row = await run(() =>
      c.var.tx(async (tx) => {
        const created = await requestLeave(tx, actor, propertyId, input);
        const approvers = await membersWithPermission(tx, propertyId, "staff:approve", {
          except: actor.userId,
        });
        const name = await staffDisplayName(tx, input.staffId);
        const type = (await listLeaveTypes(tx, actor.tenantId)).find(
          (t) => t.id === input.leaveTypeId,
        );
        await enqueuePush(
          tx,
          actor.tenantId,
          approvers.map((userId) => ({
            userId,
            propertyId,
            kind: "staff_leave_requested",
            params: { name, days: created.days, type: type?.name ?? "" },
            data: { screen: "approvals", id: created.id },
          })),
        );
        return created;
      }),
    );
    deliverPushSoon(actor.tenantId);
    c.set("audit", {
      action: "staff.leave_request",
      entity: "leave_request",
      entityId: row.id,
      after: row,
    });
    return c.json({ id: row.id, status: row.status, days: row.days }, 201);
  },
);

staff.openapi(
  write(
    "post",
    "/leave/{leaveId}/decide",
    "Approve or reject leave (not a request you entered)",
    LeaveParams,
    DecideBody,
  ),
  async (c) => {
    const { propertyId, leaveId } = c.req.valid("param");
    const input = c.req.valid("json") as z.infer<typeof DecideBody>;
    const res = await run(() =>
      c.var.tx((tx) => decideLeave(tx, actorOf(c), propertyId, leaveId, input)),
    );
    c.set("audit", {
      action: input.approve ? "staff.leave_approve" : "staff.leave_reject",
      entity: "leave_request",
      entityId: leaveId,
      before: res.before,
      after: res.after,
    });
    return c.json({ id: leaveId, status: res.after.status, version: res.after.version }, 200);
  },
);

const CancelBody = z.object({ note: text(300).nullish() }).openapi("CancelLeave");
staff.openapi(
  write(
    "post",
    "/leave/{leaveId}/cancel",
    "Withdraw pending leave, or cancel approved leave not yet started",
    LeaveParams,
    CancelBody,
  ),
  async (c) => {
    const { propertyId, leaveId } = c.req.valid("param");
    const input = c.req.valid("json") as z.infer<typeof CancelBody>;
    const res = await run(() =>
      c.var.tx((tx) => cancelLeave(tx, actorOf(c), propertyId, leaveId, input)),
    );
    c.set("audit", {
      action: "staff.leave_cancel",
      entity: "leave_request",
      entityId: leaveId,
      before: res.before,
      after: res.after,
    });
    return c.json({ id: leaveId, status: res.after.status }, 200);
  },
);

/* ---------- payroll (Full HR) ---------- */

staff.openapi(
  get(
    "/payroll",
    "Payroll preview for a month: days, leave, lateness and gross pay (Full HR, staff:payroll)",
    { params: PropertyParams, query: z.object({ month: Month }) },
    "PayrollPreview",
  ),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const { month } = c.req.valid("query");
    const actor = actorOf(c);
    const data = await run(() =>
      c.var.tx(async (tx) => ({
        ...(await payrollMonth(tx, actor, propertyId, month)),
        leaveTypes: await listLeaveTypes(tx, actor.tenantId),
      })),
    );
    return c.json(data, 200);
  },
);

staff.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/staff/payroll/csv",
    tags: ["Team & HR"],
    summary: "Payroll export as CSV (UTF-8 with BOM; amounts in Taka)",
    request: {
      params: PropertyParams,
      query: z.object({ month: Month, lang: z.enum(["en", "bn"]).optional() }),
    },
    responses: {
      200: { content: { "text/csv": { schema: z.string() } }, description: "CSV file" },
      ...errorResponses,
    },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const { month, lang } = c.req.valid("query");
    const data = await run(() => c.var.tx((tx) => payrollMonth(tx, actorOf(c), propertyId, month)));
    const language = lang ?? (c.get("user")?.locale === "bn" ? "bn" : "en");
    return c.body(payrollCsv(data.rows, language), 200, {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="payroll-${month}.csv"`,
      "cache-control": "no-store",
    });
  },
);
