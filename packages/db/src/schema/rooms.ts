import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgEnum,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { properties, tenants } from "./tenancy";

/*
 * Rooms & Accommodation and Discounts & Rates (migration 0003).
 * Money is integer paisa, percentages are basis points, dates are hotel nights.
 * Every date range is half-open [start, end): end is the check-out / first free night.
 * Child rows reference parents by (tenant_id, id) so a row can never point at
 * another tenant's parent, even though FK checks bypass RLS.
 */

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();
const tenantId = () =>
  uuid("tenant_id")
    .notNull()
    .references(() => tenants.id, { onDelete: "cascade" });
const propertyId = () =>
  uuid("property_id")
    .notNull()
    .references(() => properties.id, { onDelete: "cascade" });

export const roomStatus = pgEnum("room_status", [
  "vacant_clean",
  "vacant_dirty",
  "occupied",
  "out_of_order",
]);
export const housekeepingStatus = pgEnum("housekeeping_status", [
  "clean",
  "dirty",
  "inspected",
  "in_progress",
  "do_not_disturb",
]);
export const roomBlockReason = pgEnum("room_block_reason", [
  "maintenance",
  "renovation",
  "deep_cleaning",
  "owner_use",
  "other",
]);
export const ratePlanKind = pgEnum("rate_plan_kind", ["seasonal", "weekend"]);
export const adjustmentMode = pgEnum("adjustment_mode", ["fixed", "amount", "percent"]);
export const discountType = pgEnum("discount_type", ["percent", "fixed"]);

export const roomTypes = pgTable(
  "room_types",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    baseRatePaisa: integer("base_rate_paisa").notNull(),
    extraBedRatePaisa: integer("extra_bed_rate_paisa").notNull().default(0),
    maxAdults: smallint("max_adults").notNull().default(2),
    maxChildren: smallint("max_children").notNull().default(0),
    maxOccupancy: smallint("max_occupancy").notNull().default(2),
    bedType: text("bed_type"),
    sizeSqm: integer("size_sqm"),
    amenities: text("amenities")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    sortOrder: integer("sort_order").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("room_types_tenant_id_uq").on(t.tenantId, t.id),
    unique("room_types_property_code_uq").on(t.propertyId, t.code),
    index("room_types_property_idx").on(t.tenantId, t.propertyId),
    check("room_types_rates_ck", sql`${t.baseRatePaisa} >= 0 AND ${t.extraBedRatePaisa} >= 0`),
    check(
      "room_types_occupancy_ck",
      sql`${t.maxAdults} >= 1 AND ${t.maxChildren} >= 0 AND ${t.maxOccupancy} >= ${t.maxAdults}`,
    ),
  ],
);

export const rooms = pgTable(
  "rooms",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    roomTypeId: uuid("room_type_id").notNull(),
    number: text("number").notNull(),
    floor: smallint("floor"),
    features: text("features")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    status: roomStatus("status").notNull().default("vacant_clean"),
    housekeepingStatus: housekeepingStatus("housekeeping_status").notNull().default("clean"),
    notes: text("notes"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("rooms_tenant_id_uq").on(t.tenantId, t.id),
    unique("rooms_property_number_uq").on(t.propertyId, t.number),
    index("rooms_type_idx").on(t.tenantId, t.roomTypeId),
    foreignKey({
      name: "rooms_room_type_fk",
      columns: [t.tenantId, t.roomTypeId],
      foreignColumns: [roomTypes.tenantId, roomTypes.id],
    }).onDelete("restrict"),
  ],
);

/** Out-of-order periods. Overlap per room is prevented by an exclusion constraint in 0003. */
export const roomBlocks = pgTable(
  "room_blocks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    roomId: uuid("room_id").notNull(),
    startDate: date("start_date", { mode: "string" }).notNull(),
    /** Null = until further notice. */
    endDate: date("end_date", { mode: "string" }),
    reason: roomBlockReason("reason").notNull().default("maintenance"),
    note: text("note"),
    createdBy: text("created_by"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("room_blocks_room_idx").on(t.tenantId, t.roomId, t.startDate),
    check("room_blocks_range_ck", sql`${t.endDate} IS NULL OR ${t.endDate} > ${t.startDate}`),
    foreignKey({
      name: "room_blocks_room_fk",
      columns: [t.tenantId, t.roomId],
      foreignColumns: [rooms.tenantId, rooms.id],
    }).onDelete("cascade"),
  ],
);

/** Seasonal and weekend pricing rules. A null room type applies to every type. */
export const ratePlans = pgTable(
  "rate_plans",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    roomTypeId: uuid("room_type_id"),
    kind: ratePlanKind("kind").notNull(),
    name: text("name").notNull(),
    startDate: date("start_date", { mode: "string" }),
    endDate: date("end_date", { mode: "string" }),
    /** Weekend rules: 0 = Sunday … 6 = Saturday. Empty = the property's weekend. */
    daysOfWeek: smallint("days_of_week")
      .array()
      .notNull()
      .default(sql`'{}'::smallint[]`),
    adjustmentMode: adjustmentMode("adjustment_mode").notNull(),
    /** Paisa for fixed and amount, basis points for percent. */
    adjustmentValue: integer("adjustment_value").notNull(),
    priority: integer("priority").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("rate_plans_property_idx").on(t.tenantId, t.propertyId),
    check("rate_plans_season_ck", sql`${t.kind} <> 'seasonal' OR ${t.startDate} IS NOT NULL`),
    check(
      "rate_plans_range_ck",
      sql`${t.startDate} IS NULL OR ${t.endDate} IS NULL OR ${t.endDate} > ${t.startDate}`,
    ),
    check("rate_plans_dow_ck", sql`${t.daysOfWeek} <@ '{0,1,2,3,4,5,6}'::smallint[]`),
    check("rate_plans_value_ck", sql`${t.adjustmentMode} <> 'fixed' OR ${t.adjustmentValue} >= 0`),
    foreignKey({
      name: "rate_plans_room_type_fk",
      columns: [t.tenantId, t.roomTypeId],
      foreignColumns: [roomTypes.tenantId, roomTypes.id],
    }).onDelete("cascade"),
  ],
);

/** Per room type, per night: price, closed, minimum stay. Upserted by the bulk editor. */
export const rateOverrides = pgTable(
  "rate_overrides",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    roomTypeId: uuid("room_type_id").notNull(),
    date: date("date", { mode: "string" }).notNull(),
    /** Null = keep the computed price. */
    pricePaisa: integer("price_paisa"),
    closed: boolean("closed").notNull().default(false),
    minStay: smallint("min_stay"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("rate_overrides_type_date_uq").on(t.roomTypeId, t.date),
    index("rate_overrides_property_date_idx").on(t.tenantId, t.propertyId, t.date),
    check("rate_overrides_price_ck", sql`${t.pricePaisa} IS NULL OR ${t.pricePaisa} >= 0`),
    check("rate_overrides_min_stay_ck", sql`${t.minStay} IS NULL OR ${t.minStay} >= 1`),
    foreignKey({
      name: "rate_overrides_room_type_fk",
      columns: [t.tenantId, t.roomTypeId],
      foreignColumns: [roomTypes.tenantId, roomTypes.id],
    }).onDelete("cascade"),
  ],
);

export const discounts = pgTable(
  "discounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    name: text("name").notNull(),
    type: discountType("type").notNull(),
    /** Basis points for percent, paisa per stay for fixed. */
    value: integer("value").notNull(),
    /** Empty = every room type. */
    roomTypeIds: uuid("room_type_ids")
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    validFrom: date("valid_from", { mode: "string" }),
    /** Exclusive: the first night the discount no longer applies. */
    validTo: date("valid_to", { mode: "string" }),
    minNights: smallint("min_nights").notNull().default(1),
    maxDiscountPaisa: integer("max_discount_paisa"),
    /** Applied without a code (otherwise only through a promo code). */
    autoApply: boolean("auto_apply").notNull().default(false),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("discounts_tenant_id_uq").on(t.tenantId, t.id),
    index("discounts_property_idx").on(t.tenantId, t.propertyId),
    check(
      "discounts_value_ck",
      sql`${t.value} > 0 AND (${t.type} <> 'percent' OR ${t.value} <= 10000)`,
    ),
    check(
      "discounts_range_ck",
      sql`${t.validFrom} IS NULL OR ${t.validTo} IS NULL OR ${t.validTo} > ${t.validFrom}`,
    ),
    check("discounts_min_nights_ck", sql`${t.minNights} >= 1`),
    check("discounts_cap_ck", sql`${t.maxDiscountPaisa} IS NULL OR ${t.maxDiscountPaisa} > 0`),
  ],
);

export const promoCodes = pgTable(
  "promo_codes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    discountId: uuid("discount_id").notNull(),
    code: text("code").notNull(),
    maxUses: integer("max_uses"),
    usedCount: integer("used_count").notNull().default(0),
    perGuestLimit: integer("per_guest_limit"),
    validFrom: date("valid_from", { mode: "string" }),
    validTo: date("valid_to", { mode: "string" }),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("promo_codes_tenant_code_uq").on(t.tenantId, sql`lower(${t.code})`),
    index("promo_codes_discount_idx").on(t.tenantId, t.discountId),
    check(
      "promo_codes_uses_ck",
      sql`${t.usedCount} >= 0 AND (${t.maxUses} IS NULL OR ${t.maxUses} >= 1) AND (${t.perGuestLimit} IS NULL OR ${t.perGuestLimit} >= 1)`,
    ),
    check("promo_codes_code_ck", sql`${t.code} ~ '^[A-Za-z0-9_-]{3,32}$'`),
    check(
      "promo_codes_range_ck",
      sql`${t.validFrom} IS NULL OR ${t.validTo} IS NULL OR ${t.validTo} > ${t.validFrom}`,
    ),
    foreignKey({
      name: "promo_codes_discount_fk",
      columns: [t.tenantId, t.discountId],
      foreignColumns: [discounts.tenantId, discounts.id],
    }).onDelete("cascade"),
  ],
);
