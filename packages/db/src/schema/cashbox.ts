import type { DenominationCount } from "@resovia/core/cashbox";
import {
  bigint,
  boolean,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { user } from "./auth";
import { outlets, properties, tenants } from "./tenancy";

/*
 * Cashbox (migration 0006). Front desk and restaurant drawers, one session per
 * drawer per business day, and an append-only ledger of cash movements. The
 * SQL file adds the CHECKs, triggers and grants drizzle cannot express.
 */

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const tenantId = () =>
  uuid("tenant_id")
    .notNull()
    .references(() => tenants.id, { onDelete: "cascade" });
const propertyId = () =>
  uuid("property_id")
    .notNull()
    .references(() => properties.id, { onDelete: "cascade" });
const paisa = (name: string) => bigint(name, { mode: "number" });

export const cashboxKind = pgEnum("cashbox_kind", ["front_desk", "restaurant"]);
export const cashboxSessionStatus = pgEnum("cashbox_session_status", ["open", "closed"]);
export const cashDirection = pgEnum("cash_direction", ["in", "out"]);

export const cashboxes = pgTable(
  "cashboxes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    kind: cashboxKind("kind").notNull(),
    outletId: uuid("outlet_id").references(() => outlets.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("cashboxes_tenant_id_uq").on(t.tenantId, t.id),
    uniqueIndex("cashboxes_front_desk_uq")
      .on(t.tenantId, t.propertyId)
      .where(sql`kind = 'front_desk'`),
    uniqueIndex("cashboxes_outlet_uq")
      .on(t.tenantId, t.outletId)
      .where(sql`outlet_id IS NOT NULL`),
  ],
);

export const cashboxSessions = pgTable(
  "cashbox_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    cashboxId: uuid("cashbox_id").notNull(),
    businessDate: date("business_date").notNull(),
    status: cashboxSessionStatus("status").notNull().default("open"),
    openingFloatPaisa: paisa("opening_float_paisa").notNull(),
    openedBy: text("opened_by").notNull(),
    openedAt: timestamp("opened_at", { withTimezone: true }).notNull().defaultNow(),
    closedBy: text("closed_by"),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    expectedPaisa: paisa("expected_paisa"),
    countedPaisa: paisa("counted_paisa"),
    variancePaisa: paisa("variance_paisa"),
    denominations: jsonb("denominations").$type<DenominationCount>(),
    closeNote: text("close_note"),
    approvedBy: text("approved_by"),
  },
  (t) => [
    unique("cashbox_sessions_tenant_id_uq").on(t.tenantId, t.id),
    foreignKey({
      name: "cashbox_sessions_cashbox_fk",
      columns: [t.tenantId, t.cashboxId],
      foreignColumns: [cashboxes.tenantId, cashboxes.id],
    }).onDelete("restrict"),
    uniqueIndex("cashbox_sessions_one_open_uq")
      .on(t.tenantId, t.cashboxId)
      .where(sql`status = 'open'`),
    index("cashbox_sessions_closed_idx").on(t.tenantId, t.propertyId, t.businessDate),
  ],
);

export const cashboxEntries = pgTable(
  "cashbox_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    cashboxId: uuid("cashbox_id").notNull(),
    sessionId: uuid("session_id").notNull(),
    direction: cashDirection("direction").notNull(),
    /** One of CASH_CATEGORIES in @resovia/core/cashbox (CHECKed in SQL). */
    category: text("category").notNull(),
    amountPaisa: paisa("amount_paisa").notNull(),
    note: text("note"),
    reversesId: uuid("reverses_id"),
    handoverId: uuid("handover_id"),
    sourceType: text("source_type"),
    sourceId: uuid("source_id"),
    createdBy: text("created_by").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("cashbox_entries_tenant_id_uq").on(t.tenantId, t.id),
    unique("cashbox_entries_reverses_uq").on(t.tenantId, t.reversesId),
    foreignKey({
      name: "cashbox_entries_cashbox_fk",
      columns: [t.tenantId, t.cashboxId],
      foreignColumns: [cashboxes.tenantId, cashboxes.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "cashbox_entries_session_fk",
      columns: [t.tenantId, t.sessionId],
      foreignColumns: [cashboxSessions.tenantId, cashboxSessions.id],
    }).onDelete("restrict"),
    index("cashbox_entries_session_idx").on(t.tenantId, t.sessionId, t.createdAt),
    index("cashbox_entries_property_idx").on(t.tenantId, t.propertyId, t.createdAt),
  ],
);

export const approvalPins = pgTable(
  "approval_pins",
  {
    tenantId: tenantId(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    pinHash: text("pin_hash").notNull(),
    failedAttempts: integer("failed_attempts").notNull().default(0),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ name: "approval_pins_pk", columns: [t.tenantId, t.userId] })],
);
