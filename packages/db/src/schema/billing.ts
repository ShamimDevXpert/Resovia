import { sql } from "drizzle-orm";
import {
  bigint,
  bigserial,
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  smallint,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { user } from "./auth";
import { planCode, tenants } from "./tenancy";

export const billingInvoiceKind = pgEnum("billing_invoice_kind", [
  "subscription",
  "renewal",
  "proration",
  "manual",
]);
export const billingInvoiceStatus = pgEnum("billing_invoice_status", ["open", "paid", "void"]);
export const billingPaymentStatus = pgEnum("billing_payment_status", [
  "initiated",
  "succeeded",
  "failed",
  "cancelled",
]);

export type BillingInvoiceLine = { code: string; label: string; amountPaisa: number };

/** Resovia's invoices to its customers (0010). Amounts are fixed once issued. */
export const billingInvoices = pgTable(
  "billing_invoices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    /** Filled by the database default (global sequence). */
    number: text("number")
      .notNull()
      .default(sql`''`),
    kind: billingInvoiceKind("kind").notNull(),
    status: billingInvoiceStatus("status").notNull().default("open"),
    planCode: planCode("plan_code").notNull(),
    termMonths: smallint("term_months").notNull(),
    units: integer("units").notNull(),
    unitPricePaisa: integer("unit_price_paisa").notNull(),
    periodStart: timestamp("period_start", { withTimezone: true }),
    periodEnd: timestamp("period_end", { withTimezone: true }),
    lines: jsonb("lines").$type<BillingInvoiceLine[]>().notNull().default([]),
    subtotalPaisa: bigint("subtotal_paisa", { mode: "number" }).notNull(),
    vatBps: integer("vat_bps").notNull().default(0),
    vatPaisa: bigint("vat_paisa", { mode: "number" }).notNull().default(0),
    totalPaisa: bigint("total_paisa", { mode: "number" }).notNull(),
    includesActivation: boolean("includes_activation").notNull().default(false),
    dueAt: timestamp("due_at", { withTimezone: true }).notNull(),
    issuedAt: timestamp("issued_at", { withTimezone: true }).notNull().defaultNow(),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    voidReason: text("void_reason"),
    createdBy: text("created_by"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("billing_invoices_tenant_idx").on(t.tenantId, t.issuedAt)],
);

/** Append-only: one row per status a gateway transaction reaches. */
export const billingPayments = pgTable(
  "billing_payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    invoiceId: uuid("invoice_id").notNull(),
    tranId: text("tran_id").notNull(),
    gateway: text("gateway").$type<"sslcommerz" | "mock" | "manual">().notNull(),
    method: text("method").$type<"any" | "bkash" | "nagad" | "card" | "bank" | "other">().notNull(),
    status: billingPaymentStatus("status").notNull(),
    amountPaisa: bigint("amount_paisa", { mode: "number" }).notNull(),
    gatewayRef: text("gateway_ref"),
    cardType: text("card_type"),
    raw: jsonb("raw"),
    note: text("note"),
    actorUserId: text("actor_user_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("billing_payments_invoice_idx").on(t.tenantId, t.invoiceId, t.createdAt)],
);

/** Platform-level audit trail (not tenant-scoped). Insert-only for the app role. */
export const platformAuditLogs = pgTable("platform_audit_logs", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  actorUserId: text("actor_user_id").notNull(),
  action: text("action").notNull(),
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "set null" }),
  reason: text("reason"),
  details: jsonb("details"),
  ip: text("ip"),
  userAgent: text("user_agent"),
  requestId: text("request_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const impersonationSessions = pgTable("impersonation_sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  adminUserId: text("admin_user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  tenantId: uuid("tenant_id")
    .notNull()
    .references(() => tenants.id, { onDelete: "cascade" }),
  reason: text("reason").notNull(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  endedAt: timestamp("ended_at", { withTimezone: true }),
  ip: text("ip"),
});
