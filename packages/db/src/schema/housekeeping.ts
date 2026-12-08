import type { ChecklistItemTemplate } from "@resovia/core/housekeeping";
import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { properties, tenants } from "./tenancy";

/*
 * Housekeeping & maintenance (migration 0007). The SQL file adds the CHECKs,
 * the one-open-task-per-room index, composite FKs, RLS and grants.
 */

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

export const hkTaskType = pgEnum("hk_task_type", [
  "checkout",
  "stay_over",
  "deep_clean",
  "touch_up",
]);
export const hkTaskStatus = pgEnum("hk_task_status", [
  "pending",
  "assigned",
  "cleaning",
  "awaiting_inspection",
  "ready",
  "cancelled",
]);
export const hkTaskSource = pgEnum("hk_task_source", [
  "checkout",
  "night_audit",
  "maintenance",
  "manual",
]);
export const maintenancePriority = pgEnum("maintenance_priority", [
  "low",
  "normal",
  "high",
  "urgent",
]);
export const maintenanceStatus = pgEnum("maintenance_status", [
  "open",
  "in_progress",
  "resolved",
  "cancelled",
]);

export const checklistTemplates = pgTable(
  "checklist_templates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    taskType: hkTaskType("task_type").notNull(),
    roomTypeId: uuid("room_type_id"),
    name: text("name").notNull(),
    items: jsonb("items").$type<ChecklistItemTemplate[]>().notNull().default([]),
    isActive: boolean("is_active").notNull().default(true),
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique("checklist_templates_tenant_id_uq").on(t.tenantId, t.id)],
);

export const hkTasks = pgTable(
  "hk_tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    roomId: uuid("room_id").notNull(),
    taskType: hkTaskType("task_type").notNull(),
    status: hkTaskStatus("status").notNull().default("pending"),
    source: hkTaskSource("source").notNull(),
    sourceId: uuid("source_id"),
    businessDate: date("business_date").notNull(),
    dueAt: ts("due_at").notNull(),
    templateId: uuid("template_id"),
    note: text("note"),
    assignedTo: text("assigned_to"),
    assignedAt: ts("assigned_at"),
    startedAt: ts("started_at"),
    finishedAt: ts("finished_at"),
    inspectedAt: ts("inspected_at"),
    inspectedBy: text("inspected_by"),
    inspectionNote: text("inspection_note"),
    failCount: smallint("fail_count").notNull().default(0),
    cancelledAt: ts("cancelled_at"),
    createdBy: text("created_by"),
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("hk_tasks_tenant_id_uq").on(t.tenantId, t.id),
    index("hk_tasks_board_idx").on(t.tenantId, t.propertyId, t.status, t.businessDate),
  ],
);

export const hkTaskItems = pgTable(
  "hk_task_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    taskId: uuid("task_id").notNull(),
    position: smallint("position").notNull(),
    label: text("label").notNull(),
    done: boolean("done").notNull().default(false),
    doneBy: text("done_by"),
    doneAt: ts("done_at"),
  },
  (t) => [
    unique("hk_task_items_position_uq").on(t.taskId, t.position),
    index("hk_task_items_task_idx").on(t.tenantId, t.taskId),
  ],
);

export const maintenanceTickets = pgTable(
  "maintenance_tickets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    number: text("number").notNull(),
    roomId: uuid("room_id"),
    location: text("location"),
    title: text("title").notNull(),
    description: text("description"),
    /** One of MAINTENANCE_CATEGORIES in @resovia/core/housekeeping (CHECKed in SQL). */
    category: text("category").notNull().default("other"),
    priority: maintenancePriority("priority").notNull().default("normal"),
    status: maintenanceStatus("status").notNull().default("open"),
    reportedBy: text("reported_by").notNull(),
    assignedTo: text("assigned_to"),
    roomBlockId: uuid("room_block_id"),
    startedAt: ts("started_at"),
    resolvedAt: ts("resolved_at"),
    resolvedBy: text("resolved_by"),
    resolutionNote: text("resolution_note"),
    cancelledAt: ts("cancelled_at"),
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("maintenance_tickets_tenant_id_uq").on(t.tenantId, t.id),
    index("maintenance_tickets_board_idx").on(t.tenantId, t.propertyId, t.status),
  ],
);
