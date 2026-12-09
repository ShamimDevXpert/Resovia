import type { ModifierPick } from "@resovia/core/restaurant";
import {
  bigint,
  boolean,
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
 * Restaurant & bar (migration 0008). The SQL file adds the CHECKs, composite
 * FKs, the one-live-order-per-table index, the QR lookup function, RLS and grants.
 */

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();
const ts = (name: string) => timestamp(name, { withTimezone: true });
const money = (name: string) => bigint(name, { mode: "number" });
const tenantId = () =>
  uuid("tenant_id")
    .notNull()
    .references(() => tenants.id, { onDelete: "cascade" });
const propertyId = () =>
  uuid("property_id")
    .notNull()
    .references(() => properties.id, { onDelete: "cascade" });

export const posTableStatus = pgEnum("pos_table_status", ["active", "closed"]);
export const posStation = pgEnum("pos_station", ["kitchen", "bar"]);
export const posOrderType = pgEnum("pos_order_type", ["dine_in", "room_service", "takeaway"]);
export const posOrderStatus = pgEnum("pos_order_status", [
  "needs_approval",
  "open",
  "settled",
  "void",
]);
export const posOrderSource = pgEnum("pos_order_source", ["staff", "qr"]);
export const kdsStatus = pgEnum("kds_status", ["queued", "preparing", "ready", "served", "void"]);

export const restaurantTables = pgTable(
  "restaurant_tables",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    outletId: uuid("outlet_id").notNull(),
    name: text("name").notNull(),
    seats: smallint("seats").notNull().default(4),
    area: text("area"),
    qrToken: text("qr_token").notNull(),
    status: posTableStatus("status").notNull().default("active"),
    sort: integer("sort").notNull().default(0),
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("restaurant_tables_tenant_id_uq").on(t.tenantId, t.id),
    unique("restaurant_tables_qr_token_uq").on(t.qrToken),
    unique("restaurant_tables_name_uq").on(t.tenantId, t.outletId, t.name),
  ],
);

export const menuCategories = pgTable(
  "menu_categories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    outletId: uuid("outlet_id").notNull(),
    name: text("name").notNull(),
    nameBn: text("name_bn"),
    sort: integer("sort").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique("menu_categories_tenant_id_uq").on(t.tenantId, t.id)],
);

export const menuItems = pgTable(
  "menu_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    outletId: uuid("outlet_id").notNull(),
    categoryId: uuid("category_id").notNull(),
    name: text("name").notNull(),
    nameBn: text("name_bn"),
    description: text("description"),
    pricePaisa: money("price_paisa").notNull(),
    station: posStation("station").notNull().default("kitchen"),
    isAvailable: boolean("is_available").notNull().default(true),
    isActive: boolean("is_active").notNull().default(true),
    sort: integer("sort").notNull().default(0),
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique("menu_items_tenant_id_uq").on(t.tenantId, t.id)],
);

export const modifiers = pgTable(
  "modifiers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    menuItemId: uuid("menu_item_id").notNull(),
    name: text("name").notNull(),
    nameBn: text("name_bn"),
    priceDeltaPaisa: money("price_delta_paisa").notNull().default(0),
    sort: integer("sort").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [unique("modifiers_tenant_id_uq").on(t.tenantId, t.id)],
);

export const posOrders = pgTable(
  "pos_orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    outletId: uuid("outlet_id").notNull(),
    code: text("code").notNull(),
    type: posOrderType("type").notNull(),
    source: posOrderSource("source").notNull().default("staff"),
    status: posOrderStatus("status").notNull().default("open"),
    tableId: uuid("table_id"),
    bookingId: uuid("booking_id"),
    roomId: uuid("room_id"),
    guestName: text("guest_name"),
    covers: smallint("covers"),
    note: text("note"),
    serviceChargeBps: integer("service_charge_bps").notNull(),
    vatBps: integer("vat_bps").notNull(),
    subtotalPaisa: money("subtotal_paisa").notNull().default(0),
    discountPaisa: money("discount_paisa").notNull().default(0),
    discountBps: integer("discount_bps"),
    discountReason: text("discount_reason"),
    discountApprovedBy: text("discount_approved_by"),
    serviceChargePaisa: money("service_charge_paisa").notNull().default(0),
    vatPaisa: money("vat_paisa").notNull().default(0),
    totalPaisa: money("total_paisa").notNull().default(0),
    roundingPaisa: money("rounding_paisa").notNull().default(0),
    settleMethod: text("settle_method").$type<
      "cash" | "card" | "bkash" | "nagad" | "bank" | "room"
    >(),
    paidPaisa: money("paid_paisa"),
    settledAt: ts("settled_at"),
    settledBy: text("settled_by"),
    cashboxSessionId: uuid("cashbox_session_id"),
    cashboxEntryId: uuid("cashbox_entry_id"),
    folioLineId: uuid("folio_line_id"),
    acceptedAt: ts("accepted_at"),
    acceptedBy: text("accepted_by"),
    voidReason: text("void_reason"),
    voidedAt: ts("voided_at"),
    voidedBy: text("voided_by"),
    voidApprovedBy: text("void_approved_by"),
    openedBy: text("opened_by"),
    openedAt: timestamp("opened_at", { withTimezone: true }).notNull().defaultNow(),
    version: integer("version").notNull().default(1),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("pos_orders_tenant_id_uq").on(t.tenantId, t.id),
    unique("pos_orders_code_uq").on(t.tenantId, t.propertyId, t.code),
  ],
);

export const posOrderItems = pgTable(
  "pos_order_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    orderId: uuid("order_id").notNull(),
    menuItemId: uuid("menu_item_id"),
    name: text("name").notNull(),
    nameBn: text("name_bn"),
    station: posStation("station").notNull(),
    unitPricePaisa: money("unit_price_paisa").notNull(),
    quantity: smallint("quantity").notNull(),
    modifiers: jsonb("modifiers").$type<ModifierPick[]>().notNull().default([]),
    lineTotalPaisa: money("line_total_paisa").notNull(),
    note: text("note"),
    kdsStatus: kdsStatus("kds_status").notNull().default("queued"),
    awaitingApproval: boolean("awaiting_approval").notNull().default(false),
    sentAt: ts("sent_at"),
    startedAt: ts("started_at"),
    readyAt: ts("ready_at"),
    servedAt: ts("served_at"),
    voidedAt: ts("voided_at"),
    voidedBy: text("voided_by"),
    voidReason: text("void_reason"),
    voidApprovedBy: text("void_approved_by"),
    createdBy: text("created_by"),
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique("pos_order_items_tenant_id_uq").on(t.tenantId, t.id)],
);
