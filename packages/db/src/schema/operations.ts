import {
  bigint,
  boolean,
  date,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { properties, tenants } from "./tenancy";

/*
 * Inventory, expenses, other services and meals (migration 0012). The SQL file
 * adds the CHECKs, composite FKs, case-insensitive name indexes, RLS and grants.
 * Quantities are integer thousandths of a unit; money is integer paisa.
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

export const stockMoveKind = pgEnum("stock_move_kind", [
  "opening",
  "purchase",
  "issue",
  "adjustment",
]);
export const poStatus = pgEnum("po_status", [
  "draft",
  "ordered",
  "partially_received",
  "received",
  "cancelled",
]);
export const expensePaidFrom = pgEnum("expense_paid_from", ["cashbox", "bank"]);
export const expenseStatus = pgEnum("expense_status", ["posted", "void"]);
export const serviceKind = pgEnum("service_kind", ["laundry", "transport", "tour", "spa", "other"]);
export const serviceSettleMethod = pgEnum("service_settle_method", ["folio", "cash"]);
export const serviceOrderStatus = pgEnum("service_order_status", ["posted", "void"]);

export const suppliers = pgTable(
  "suppliers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    name: text("name").notNull(),
    contactName: text("contact_name"),
    phone: text("phone"),
    email: text("email"),
    address: text("address"),
    note: text("note"),
    isActive: boolean("is_active").notNull().default(true),
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique("suppliers_tenant_id_uq").on(t.tenantId, t.id)],
);

export const stockItems = pgTable(
  "stock_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    name: text("name").notNull(),
    nameBn: text("name_bn"),
    sku: text("sku"),
    category: text("category"),
    unit: text("unit").notNull(),
    reorderLevelMilli: money("reorder_level_milli"),
    onHandMilli: money("on_hand_milli").notNull().default(0),
    avgCostPaisa: money("avg_cost_paisa").notNull().default(0),
    defaultSupplierId: uuid("default_supplier_id"),
    isActive: boolean("is_active").notNull().default(true),
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique("stock_items_tenant_id_uq").on(t.tenantId, t.id)],
);

export const purchaseOrders = pgTable(
  "purchase_orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    code: text("code").notNull(),
    supplierId: uuid("supplier_id").notNull(),
    status: poStatus("status").notNull().default("draft"),
    orderDate: date("order_date").notNull(),
    expectedDate: date("expected_date"),
    note: text("note"),
    totalPaisa: money("total_paisa").notNull().default(0),
    receivedValuePaisa: money("received_value_paisa").notNull().default(0),
    paidPaisa: money("paid_paisa").notNull().default(0),
    orderedAt: ts("ordered_at"),
    orderedBy: text("ordered_by"),
    cancelledAt: ts("cancelled_at"),
    cancelledBy: text("cancelled_by"),
    cancelReason: text("cancel_reason"),
    createdBy: text("created_by").notNull(),
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("purchase_orders_tenant_id_uq").on(t.tenantId, t.id),
    unique("purchase_orders_code_uq").on(t.tenantId, t.propertyId, t.code),
  ],
);

export const purchaseOrderLines = pgTable(
  "purchase_order_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    purchaseOrderId: uuid("purchase_order_id").notNull(),
    itemId: uuid("item_id").notNull(),
    quantityMilli: money("quantity_milli").notNull(),
    unitCostPaisa: money("unit_cost_paisa").notNull(),
    receivedMilli: money("received_milli").notNull().default(0),
    lineTotalPaisa: money("line_total_paisa").notNull(),
    sort: integer("sort").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    unique("purchase_order_lines_tenant_id_uq").on(t.tenantId, t.id),
    unique("purchase_order_lines_item_uq").on(t.tenantId, t.purchaseOrderId, t.itemId),
  ],
);

export const stockMoves = pgTable(
  "stock_moves",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    itemId: uuid("item_id").notNull(),
    kind: stockMoveKind("kind").notNull(),
    quantityMilli: money("quantity_milli").notNull(),
    unitCostPaisa: money("unit_cost_paisa").notNull(),
    valuePaisa: money("value_paisa").notNull(),
    balanceAfterMilli: money("balance_after_milli").notNull(),
    department: text("department"),
    reason: text("reason"),
    note: text("note"),
    purchaseOrderId: uuid("purchase_order_id"),
    purchaseOrderLineId: uuid("purchase_order_line_id"),
    reversesId: uuid("reverses_id"),
    createdBy: text("created_by").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("stock_moves_tenant_id_uq").on(t.tenantId, t.id),
    unique("stock_moves_reverses_uq").on(t.tenantId, t.reversesId),
  ],
);

export const expenseCategories = pgTable(
  "expense_categories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    code: text("code"),
    name: text("name").notNull(),
    nameBn: text("name_bn"),
    isActive: boolean("is_active").notNull().default(true),
    sort: integer("sort").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("expense_categories_tenant_id_uq").on(t.tenantId, t.id),
    unique("expense_categories_code_uq").on(t.tenantId, t.propertyId, t.code),
  ],
);

export const expenses = pgTable(
  "expenses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    code: text("code").notNull(),
    expenseDate: date("expense_date").notNull(),
    categoryId: uuid("category_id").notNull(),
    supplierId: uuid("supplier_id"),
    description: text("description").notNull(),
    amountPaisa: money("amount_paisa").notNull(),
    paidFrom: expensePaidFrom("paid_from").notNull(),
    reference: text("reference"),
    cashboxId: uuid("cashbox_id"),
    cashboxSessionId: uuid("cashbox_session_id"),
    cashboxEntryId: uuid("cashbox_entry_id"),
    purchaseOrderId: uuid("purchase_order_id"),
    receiptKey: text("receipt_key"),
    receiptContentType: text("receipt_content_type"),
    status: expenseStatus("status").notNull().default("posted"),
    voidReason: text("void_reason"),
    voidedAt: ts("voided_at"),
    voidedBy: text("voided_by"),
    voidEntryId: uuid("void_entry_id"),
    createdBy: text("created_by").notNull(),
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("expenses_tenant_id_uq").on(t.tenantId, t.id),
    unique("expenses_code_uq").on(t.tenantId, t.propertyId, t.code),
  ],
);

export const serviceItems = pgTable(
  "service_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    kind: serviceKind("kind").notNull(),
    name: text("name").notNull(),
    nameBn: text("name_bn"),
    unit: text("unit").notNull().default("item"),
    pricePaisa: money("price_paisa").notNull(),
    serviceCharge: boolean("service_charge").notNull().default(true),
    vat: boolean("vat").notNull().default(true),
    isActive: boolean("is_active").notNull().default(true),
    sort: integer("sort").notNull().default(0),
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique("service_items_tenant_id_uq").on(t.tenantId, t.id)],
);

export const serviceOrders = pgTable(
  "service_orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    code: text("code").notNull(),
    serviceItemId: uuid("service_item_id"),
    kind: serviceKind("kind").notNull(),
    name: text("name").notNull(),
    bookingId: uuid("booking_id"),
    roomId: uuid("room_id"),
    guestName: text("guest_name"),
    quantity: integer("quantity").notNull(),
    unitPricePaisa: money("unit_price_paisa").notNull(),
    amountPaisa: money("amount_paisa").notNull(),
    serviceChargePaisa: money("service_charge_paisa").notNull(),
    vatPaisa: money("vat_paisa").notNull(),
    totalPaisa: money("total_paisa").notNull(),
    settleMethod: serviceSettleMethod("settle_method").notNull(),
    folioLineId: uuid("folio_line_id"),
    cashboxSessionId: uuid("cashbox_session_id"),
    cashboxEntryId: uuid("cashbox_entry_id"),
    serviceDate: date("service_date").notNull(),
    note: text("note"),
    status: serviceOrderStatus("status").notNull().default("posted"),
    voidReason: text("void_reason"),
    voidedAt: ts("voided_at"),
    voidedBy: text("voided_by"),
    voidFolioLineId: uuid("void_folio_line_id"),
    voidEntryId: uuid("void_entry_id"),
    createdBy: text("created_by").notNull(),
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("service_orders_tenant_id_uq").on(t.tenantId, t.id),
    unique("service_orders_code_uq").on(t.tenantId, t.propertyId, t.code),
  ],
);

export const mealPlans = pgTable(
  "meal_plans",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    nameBn: text("name_bn"),
    breakfast: boolean("breakfast").notNull().default(false),
    lunch: boolean("lunch").notNull().default(false),
    dinner: boolean("dinner").notNull().default(false),
    priceAdultPaisa: money("price_adult_paisa").notNull().default(0),
    priceChildPaisa: money("price_child_paisa").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
    sort: integer("sort").notNull().default(0),
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("meal_plans_tenant_id_uq").on(t.tenantId, t.id),
    unique("meal_plans_code_uq").on(t.tenantId, t.propertyId, t.code),
  ],
);

export const bookingMealCharges = pgTable(
  "booking_meal_charges",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    bookingId: uuid("booking_id").notNull(),
    mealPlanId: uuid("meal_plan_id").notNull(),
    folioLineId: uuid("folio_line_id").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("booking_meal_charges_tenant_id_uq").on(t.tenantId, t.id),
    unique("booking_meal_charges_line_uq").on(t.tenantId, t.folioLineId),
  ],
);
