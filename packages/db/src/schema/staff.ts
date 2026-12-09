import type {
  AttendanceSource,
  AttendanceStatus,
  CorrectionStatus,
  EmploymentType,
  HrMode,
  LeaveStatus,
  SalaryBasis,
  StaffStatus,
} from "@resovia/core/staff";
import type { OutsideFenceRule } from "@resovia/core/mobile";
import {
  bigint,
  boolean,
  date,
  doublePrecision,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { properties, tenants } from "./tenancy";

/*
 * Team & HR (migration 0011). The SQL file adds the CHECKs, the leave overlap
 * exclusion, composite FKs, RLS and grants.
 */

/** Where the phone was at a self check-in or check-out. */
export type AttendanceLocation = {
  lat: number;
  lng: number;
  accuracyM: number | null;
  /** Metres from the property fence centre; null without a fence. */
  distanceM: number | null;
  /** null: no fence set. */
  inside: boolean | null;
  /** The phone's clock when the button was pressed. */
  deviceAt: string;
  /** Sent later from the offline queue. */
  queued: boolean;
} | null;

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();
const ts = (name: string) => timestamp(name, { withTimezone: true });
const tenantId = () =>
  uuid("tenant_id")
    .notNull()
    .references(() => tenants.id, { onDelete: "cascade" });
const propertyId = () =>
  uuid("property_id")
    .notNull()
    .references(() => properties.id, { onDelete: "cascade" });

export const hrSettings = pgTable(
  "hr_settings",
  {
    tenantId: tenantId(),
    propertyId: propertyId(),
    mode: text("mode").$type<HrMode>().notNull().default("easy"),
    /** Staff may check themselves in from the Resovia Staff app (0014). */
    selfCheckIn: boolean("self_check_in").notNull().default(true),
    fenceLat: doublePrecision("fence_lat"),
    fenceLng: doublePrecision("fence_lng"),
    fenceRadiusM: integer("fence_radius_m").notNull().default(200),
    outsideFence: text("outside_fence").$type<OutsideFenceRule>().notNull().default("flag"),
    requireLocation: boolean("require_location").notNull().default(true),
    updatedBy: text("updated_by"),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ name: "hr_settings_pk", columns: [t.tenantId, t.propertyId] })],
);

export const departments = pgTable(
  "departments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    name: text("name").notNull(),
    nameBn: text("name_bn"),
    sort: integer("sort").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique("departments_tenant_id_uq").on(t.tenantId, t.id)],
);

export const shifts = pgTable(
  "shifts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    name: text("name").notNull(),
    startTime: text("start_time").notNull(),
    endTime: text("end_time").notNull(),
    graceMinutes: smallint("grace_minutes").notNull().default(10),
    color: text("color").notNull().default("info"),
    isActive: boolean("is_active").notNull().default(true),
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique("shifts_tenant_id_uq").on(t.tenantId, t.id)],
);

export const staffProfiles = pgTable(
  "staff_profiles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    userId: text("user_id"),
    employeeCode: text("employee_code").notNull(),
    fullName: text("full_name").notNull(),
    phone: text("phone"),
    departmentId: uuid("department_id"),
    designation: text("designation"),
    propertyId: uuid("property_id"),
    employmentType: text("employment_type").$type<EmploymentType>().notNull().default("full_time"),
    joinedOn: date("joined_on"),
    leftOn: date("left_on"),
    status: text("status").$type<StaffStatus>().notNull().default("active"),
    salaryBasis: text("salary_basis").$type<SalaryBasis>().notNull().default("monthly"),
    baseSalaryPaisa: bigint("base_salary_paisa", { mode: "number" }).notNull().default(0),
    defaultShiftId: uuid("default_shift_id"),
    weeklyOff: smallint("weekly_off").array().notNull().default([5]),
    notes: text("notes"),
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("staff_profiles_tenant_id_uq").on(t.tenantId, t.id),
    unique("staff_profiles_code_uq").on(t.tenantId, t.employeeCode),
  ],
);

export const shiftSchedule = pgTable(
  "shift_schedule",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    staffId: uuid("staff_id").notNull(),
    workDate: date("work_date").notNull(),
    shiftId: uuid("shift_id"),
    isOff: boolean("is_off").notNull().default(false),
    updatedBy: text("updated_by"),
    updatedAt: updatedAt(),
  },
  (t) => [unique("shift_schedule_day_uq").on(t.tenantId, t.staffId, t.workDate)],
);

export const attendanceRecords = pgTable(
  "attendance_records",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    staffId: uuid("staff_id").notNull(),
    workDate: date("work_date").notNull(),
    status: text("status").$type<AttendanceStatus>().notNull(),
    checkInAt: ts("check_in_at"),
    checkOutAt: ts("check_out_at"),
    shiftId: uuid("shift_id"),
    lateMinutes: integer("late_minutes").notNull().default(0),
    source: text("source").$type<AttendanceSource>().notNull().default("manual"),
    note: text("note"),
    corrected: boolean("corrected").notNull().default(false),
    markedBy: text("marked_by"),
    /** Self check-in from the app (0014): where the phone was. */
    checkInLocation: jsonb("check_in_location").$type<AttendanceLocation>(),
    checkOutLocation: jsonb("check_out_location").$type<AttendanceLocation>(),
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("attendance_records_tenant_id_uq").on(t.tenantId, t.id),
    unique("attendance_records_day_uq").on(t.tenantId, t.staffId, t.workDate),
  ],
);

export type CorrectionBefore = {
  status: AttendanceStatus;
  checkIn: string | null;
  checkOut: string | null;
} | null;

export const attendanceCorrections = pgTable(
  "attendance_corrections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    staffId: uuid("staff_id").notNull(),
    workDate: date("work_date").notNull(),
    attendanceId: uuid("attendance_id"),
    status: text("status").$type<CorrectionStatus>().notNull().default("pending"),
    requestedStatus: text("requested_status").$type<AttendanceStatus>().notNull(),
    requestedCheckIn: text("requested_check_in"),
    requestedCheckOut: text("requested_check_out"),
    reason: text("reason").notNull(),
    before: jsonb("before").$type<CorrectionBefore>(),
    requestedBy: text("requested_by").notNull(),
    requestedAt: ts("requested_at").notNull().defaultNow(),
    decidedBy: text("decided_by"),
    decidedAt: ts("decided_at"),
    decisionNote: text("decision_note"),
  },
  (t) => [unique("attendance_corrections_tenant_id_uq").on(t.tenantId, t.id)],
);

export const leaveTypes = pgTable(
  "leave_types",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    nameBn: text("name_bn"),
    paid: boolean("paid").notNull().default(true),
    annualDays: smallint("annual_days").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
    sort: integer("sort").notNull().default(0),
  },
  (t) => [
    unique("leave_types_tenant_id_uq").on(t.tenantId, t.id),
    unique("leave_types_code_uq").on(t.tenantId, t.code),
  ],
);

export const leaveRequests = pgTable(
  "leave_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    staffId: uuid("staff_id").notNull(),
    leaveTypeId: uuid("leave_type_id").notNull(),
    startDate: date("start_date").notNull(),
    endDate: date("end_date").notNull(),
    days: smallint("days").notNull(),
    reason: text("reason"),
    status: text("status").$type<LeaveStatus>().notNull().default("pending"),
    requestedBy: text("requested_by").notNull(),
    decidedBy: text("decided_by"),
    decidedAt: ts("decided_at"),
    decisionNote: text("decision_note"),
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique("leave_requests_tenant_id_uq").on(t.tenantId, t.id)],
);
