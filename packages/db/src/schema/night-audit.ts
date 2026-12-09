import type { NightAuditSummary } from "@resovia/core/night-audit";
import {
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { properties, tenants } from "./tenancy";

/* Night audit runs (migration 0009). RLS, CHECKs and grants are in the SQL. */

export const nightAuditStatus = pgEnum("night_audit_status", ["running", "completed", "failed"]);
export const nightAuditTrigger = pgEnum("night_audit_trigger", ["schedule", "manual"]);

export const nightAuditRuns = pgTable(
  "night_audit_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    propertyId: uuid("property_id")
      .notNull()
      .references(() => properties.id, { onDelete: "cascade" }),
    /** The business date this run closes. */
    businessDate: date("business_date", { mode: "string" }).notNull(),
    status: nightAuditStatus("status").notNull().default("running"),
    trigger: nightAuditTrigger("trigger").notNull(),
    triggeredBy: text("triggered_by"),
    attempts: integer("attempts").notNull().default(1),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    summary: jsonb("summary").$type<NightAuditSummary>(),
    error: text("error"),
    emailedAt: timestamp("emailed_at", { withTimezone: true }),
    emailRecipients: text("email_recipients").array().notNull().default([]),
  },
  (t) => [
    unique("night_audit_runs_tenant_id_uq").on(t.tenantId, t.id),
    unique("night_audit_runs_date_uq").on(t.tenantId, t.propertyId, t.businessDate),
    index("night_audit_runs_property_idx").on(t.tenantId, t.propertyId, t.businessDate),
  ],
);
