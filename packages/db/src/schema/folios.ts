import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { properties, tenants } from "./tenancy";

/*
 * Folios and payments (migration 0005). Folio lines, payments and invoices are
 * append-only: corrections are reversal rows pointing at the original through
 * reverses_id. Composite tenant foreign keys live in the SQL.
 */

const tenantId = () =>
  uuid("tenant_id")
    .notNull()
    .references(() => tenants.id, { onDelete: "cascade" });
const propertyId = () =>
  uuid("property_id")
    .notNull()
    .references(() => properties.id, { onDelete: "cascade" });
const ts = (name: string) => timestamp(name, { withTimezone: true });
const money = (name: string) => bigint(name, { mode: "number" });

export const folioStatus = pgEnum("folio_status", ["open", "settled", "billed_to_company"]);
export const folioLineKind = pgEnum("folio_line_kind", [
  "room",
  "early_check_in",
  "late_check_out",
  "discount",
  "extra",
  "adjustment",
]);

export const folios = pgTable(
  "folios",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    bookingId: uuid("booking_id").notNull(),
    status: folioStatus("status").notNull().default("open"),
    billToCompany: boolean("bill_to_company").notNull().default(false),
    companyName: text("company_name"),
    companyAddress: text("company_address"),
    companyTaxId: text("company_tax_id"),
    closedAt: ts("closed_at"),
    closedBy: text("closed_by"),
    version: integer("version").notNull().default(1),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    unique("folios_tenant_id_uq").on(t.tenantId, t.id),
    unique("folios_booking_uq").on(t.tenantId, t.bookingId),
    index("folios_property_status_idx").on(t.tenantId, t.propertyId, t.status),
  ],
);

export const folioLines = pgTable(
  "folio_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    folioId: uuid("folio_id").notNull(),
    kind: folioLineKind("kind").notNull(),
    description: text("description").notNull(),
    serviceDate: date("service_date"),
    bookingRoomId: uuid("booking_room_id"),
    amountPaisa: money("amount_paisa").notNull(),
    serviceChargePaisa: money("service_charge_paisa").notNull().default(0),
    vatPaisa: money("vat_paisa").notNull().default(0),
    totalPaisa: money("total_paisa").notNull(),
    reversesId: uuid("reverses_id"),
    reason: text("reason"),
    postedBy: text("posted_by").notNull(),
    postedAt: ts("posted_at").notNull().defaultNow(),
  },
  (t) => [
    unique("folio_lines_tenant_id_uq").on(t.tenantId, t.id),
    unique("folio_lines_reverses_uq").on(t.tenantId, t.reversesId),
    index("folio_lines_folio_idx").on(t.tenantId, t.folioId, t.postedAt),
    check(
      "folio_lines_total_ck",
      sql`${t.totalPaisa} = ${t.amountPaisa} + ${t.serviceChargePaisa} + ${t.vatPaisa}`,
    ),
  ],
);

export const cashboxSessions = pgTable(
  "cashbox_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    openedBy: text("opened_by").notNull(),
    openedAt: ts("opened_at").notNull().defaultNow(),
    openingFloatPaisa: money("opening_float_paisa").notNull().default(0),
    closedAt: ts("closed_at"),
    closedBy: text("closed_by"),
    closingCountPaisa: money("closing_count_paisa"),
  },
  (t) => [unique("cashbox_sessions_tenant_id_uq").on(t.tenantId, t.id)],
);

export const documentCounters = pgTable(
  "document_counters",
  {
    tenantId: tenantId(),
    propertyId: propertyId(),
    kind: text("kind").$type<"invoice" | "receipt">().notNull(),
    lastValue: integer("last_value").notNull().default(0),
  },
  (t) => [
    primaryKey({ name: "document_counters_pk", columns: [t.tenantId, t.propertyId, t.kind] }),
  ],
);

export const invoices = pgTable(
  "invoices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    folioId: uuid("folio_id").notNull(),
    number: text("number").notNull(),
    snapshot: jsonb("snapshot").notNull(),
    totalPaisa: money("total_paisa").notNull(),
    balancePaisa: money("balance_paisa").notNull(),
    issuedBy: text("issued_by").notNull(),
    issuedAt: ts("issued_at").notNull().defaultNow(),
  },
  (t) => [
    unique("invoices_number_uq").on(t.tenantId, t.propertyId, t.number),
    unique("invoices_folio_uq").on(t.tenantId, t.folioId),
  ],
);
