import { sql } from "drizzle-orm";
import {
  bigint,
  bigserial,
  boolean,
  check,
  customType,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { roomTypes, rooms } from "./rooms";
import { properties, tenants } from "./tenancy";

/*
 * Bookings (migration 0004). Stays are half-open [check_in, check_out): the
 * check-out day is free for the next arrival. Money is integer paisa.
 * booking_rooms carries the exclusion constraint that makes a double booking
 * impossible; it is added by hand in the SQL because drizzle cannot express it.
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

const daterange = customType<{ data: string }>({ dataType: () => "daterange" });

export const bookingStatus = pgEnum("booking_status", [
  "tentative",
  "confirmed",
  "checked_in",
  "checked_out",
  "cancelled",
  "no_show",
]);
export const bookingSource = pgEnum("booking_source", [
  "direct",
  "walk_in",
  "phone",
  "website",
  "ota",
  "agent",
  "corporate",
  // 0015: booked on the Resovia marketplace (web or Guest app).
  "marketplace",
]);
export const priceMode = pgEnum("price_mode", ["quoted", "deal"]);
export const guestDocumentKind = pgEnum("guest_document_kind", [
  "nid",
  "passport",
  "visa",
  "driving_licence",
  "other",
]);
export const paymentMethod = pgEnum("payment_method", [
  "cash",
  "card",
  "bkash",
  "nagad",
  "rocket",
  "bank",
  "other",
  // 0015: paid online through the marketplace gateway.
  "online",
]);

export type GuestPreferences = {
  roomIds?: string[];
  floor?: number;
  features?: string[];
  notes?: string;
};

export const guests = pgTable(
  "guests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    fullName: text("full_name").notNull(),
    phone: text("phone"),
    email: text("email"),
    nationality: text("nationality"),
    dateOfBirth: date("date_of_birth"),
    address: text("address"),
    preferences: jsonb("preferences").$type<GuestPreferences>().notNull().default({}),
    isVip: boolean("is_vip").notNull().default(false),
    // 0005: the ID checked at check-in.
    idKind: guestDocumentKind("id_kind"),
    idNumber: text("id_number"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("guests_tenant_id_uq").on(t.tenantId, t.id),
    index("guests_tenant_phone_idx").on(t.tenantId, t.phone),
    index("guests_tenant_name_idx").on(t.tenantId, sql`lower(${t.fullName})`),
    check("guests_name_ck", sql`length(trim(${t.fullName})) > 0`),
    check(
      "guests_nationality_ck",
      sql`${t.nationality} IS NULL OR ${t.nationality} ~ '^[A-Z]{2}$'`,
    ),
  ],
);

/** Scans live in a private R2 bucket; the row keeps the object key, never the file or full ID number. */
export const guestDocuments = pgTable(
  "guest_documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    guestId: uuid("guest_id").notNull(),
    kind: guestDocumentKind("kind").notNull(),
    numberLast4: text("number_last4"),
    r2Key: text("r2_key").notNull().unique(),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    uploadedBy: text("uploaded_by").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      name: "guest_documents_guest_fk",
      columns: [t.tenantId, t.guestId],
      foreignColumns: [guests.tenantId, guests.id],
    }).onDelete("cascade"),
    index("guest_documents_guest_idx").on(t.tenantId, t.guestId),
    check(
      "guest_documents_type_ck",
      sql`${t.contentType} IN ('image/jpeg','image/png','image/webp','application/pdf')`,
    ),
    check("guest_documents_size_ck", sql`${t.sizeBytes} > 0 AND ${t.sizeBytes} <= 10485760`),
    check(
      "guest_documents_last4_ck",
      sql`${t.numberLast4} IS NULL OR ${t.numberLast4} ~ '^[A-Za-z0-9]{1,4}$'`,
    ),
  ],
);

/** One row per property; the next booking number is taken under a row lock. */
export const bookingCounters = pgTable(
  "booking_counters",
  {
    tenantId: tenantId(),
    propertyId: propertyId(),
    lastValue: integer("last_value").notNull().default(0),
  },
  (t) => [primaryKey({ name: "booking_counters_pk", columns: [t.tenantId, t.propertyId] })],
);

export const bookings = pgTable(
  "bookings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    code: text("code").notNull(),
    guestId: uuid("guest_id").notNull(),
    source: bookingSource("source").notNull(),
    status: bookingStatus("status").notNull().default("confirmed"),
    /** Earliest and latest night across the booking's rooms, kept in sync by the API. */
    checkIn: date("check_in").notNull(),
    checkOut: date("check_out").notNull(),
    adults: smallint("adults").notNull().default(1),
    children: smallint("children").notNull().default(0),
    /** Meal plan (0012). Null = no plan chosen (room only). */
    mealPlanId: uuid("meal_plan_id"),
    discountId: uuid("discount_id"),
    promoCodeId: uuid("promo_code_id"),
    discountPaisa: bigint("discount_paisa", { mode: "number" }).notNull().default(0),
    depositDuePaisa: bigint("deposit_due_paisa", { mode: "number" }).notNull().default(0),
    totalPaisa: bigint("total_paisa", { mode: "number" }).notNull().default(0),
    notes: text("notes"),
    /** Bumped on every change; a stale drag is refused. */
    version: integer("version").notNull().default(1),
    checkedInAt: timestamp("checked_in_at", { withTimezone: true }),
    checkedOutAt: timestamp("checked_out_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    createdBy: text("created_by").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("bookings_tenant_id_uq").on(t.tenantId, t.id),
    unique("bookings_property_code_uq").on(t.tenantId, t.propertyId, t.code),
    foreignKey({
      name: "bookings_guest_fk",
      columns: [t.tenantId, t.guestId],
      foreignColumns: [guests.tenantId, guests.id],
    }).onDelete("restrict"),
    // bookings_discount_fk and bookings_promo_code_fk are composite (tenant_id, id)
    // with ON DELETE SET NULL (column), written by hand in 0004_bookings.sql.
    index("bookings_stay_idx").on(t.tenantId, t.propertyId, t.checkIn, t.checkOut),
    index("bookings_guest_idx").on(t.tenantId, t.guestId),
    check("bookings_code_ck", sql`${t.code} ~ '^BK-[0-9]{4,}$'`),
    check("bookings_dates_ck", sql`${t.checkOut} > ${t.checkIn}`),
    check("bookings_party_ck", sql`${t.adults} >= 1 AND ${t.children} >= 0`),
    check(
      "bookings_money_ck",
      sql`${t.discountPaisa} >= 0 AND ${t.depositDuePaisa} >= 0 AND ${t.totalPaisa} >= 0`,
    ),
  ],
);

export const bookingRooms = pgTable(
  "booking_rooms",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    bookingId: uuid("booking_id").notNull(),
    roomTypeId: uuid("room_type_id").notNull(),
    /** null = the "No room" lane. */
    roomId: uuid("room_id"),
    checkIn: date("check_in").notNull(),
    checkOut: date("check_out").notNull(),
    stay: daterange("stay").generatedAlwaysAs(sql`daterange(check_in, check_out, '[)')`),
    /** Paisa, one per night in stay order. */
    nightlyRates: bigint("nightly_rates", { mode: "number" }).array().notNull(),
    priceMode: priceMode("price_mode").notNull().default("quoted"),
    adults: smallint("adults").notNull().default(1),
    children: smallint("children").notNull().default(0),
    /** True while the booking is tentative, confirmed or checked in. */
    holdsInventory: boolean("holds_inventory").notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("booking_rooms_tenant_id_uq").on(t.tenantId, t.id),
    foreignKey({
      name: "booking_rooms_booking_fk",
      columns: [t.tenantId, t.bookingId],
      foreignColumns: [bookings.tenantId, bookings.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "booking_rooms_room_type_fk",
      columns: [t.tenantId, t.roomTypeId],
      foreignColumns: [roomTypes.tenantId, roomTypes.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "booking_rooms_room_fk",
      columns: [t.tenantId, t.roomId],
      foreignColumns: [rooms.tenantId, rooms.id],
    }).onDelete("restrict"),
    index("booking_rooms_board_idx")
      .on(t.tenantId, t.propertyId, t.roomTypeId, t.checkIn, t.checkOut)
      .where(sql`holds_inventory`),
    index("booking_rooms_booking_idx").on(t.tenantId, t.bookingId),
    check("booking_rooms_dates_ck", sql`${t.checkOut} > ${t.checkIn}`),
    check(
      "booking_rooms_rates_ck",
      sql`cardinality(${t.nightlyRates}) = (${t.checkOut} - ${t.checkIn}) AND 0 <= ALL(${t.nightlyRates})`,
    ),
    check("booking_rooms_party_ck", sql`${t.adults} >= 1 AND ${t.children} >= 0`),
  ],
);

/** Money received. Append-only: refunds are negative rows. The Payments module extends this table. */
export const payments = pgTable(
  "payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    bookingId: uuid("booking_id"),
    method: paymentMethod("method").notNull(),
    amountPaisa: bigint("amount_paisa", { mode: "number" }).notNull(),
    reference: text("reference"),
    isDeposit: boolean("is_deposit").notNull().default(false),
    receivedBy: text("received_by").notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    // 0005: folio link, refunds as reversals, receipts, cashbox session (FKs in the SQL).
    folioId: uuid("folio_id"),
    reversesId: uuid("reverses_id"),
    cashboxSessionId: uuid("cashbox_session_id"),
    receiptNo: text("receipt_no"),
    reason: text("reason"),
  },
  (t) => [
    foreignKey({
      name: "payments_booking_fk",
      columns: [t.tenantId, t.bookingId],
      foreignColumns: [bookings.tenantId, bookings.id],
    }).onDelete("restrict"),
    index("payments_booking_idx").on(t.tenantId, t.bookingId),
    check("payments_amount_ck", sql`${t.amountPaisa} <> 0`),
  ],
);

/** Append-only change feed for live screens; the SSE route streams rows after Last-Event-ID. */
export const propertyEvents = pgTable(
  "property_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    topic: text("topic").notNull(),
    entityId: uuid("entity_id").notNull(),
    version: integer("version"),
    actorUserId: text("actor_user_id"),
    createdAt: createdAt(),
  },
  (t) => [index("property_events_feed_idx").on(t.tenantId, t.propertyId, t.id)],
);
