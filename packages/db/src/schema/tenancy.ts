import { sql } from "drizzle-orm";
import {
  bigint,
  bigserial,
  boolean,
  date,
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
import { user } from "./auth";

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();
const tenantId = () =>
  uuid("tenant_id")
    .notNull()
    .references(() => tenants.id, { onDelete: "cascade" });

export const planCode = pgEnum("plan_code", ["starter", "business", "ultra", "custom", "pos"]);
export const subscriptionStatus = pgEnum("subscription_status", [
  "trial",
  "active",
  "past_due",
  "cancelled",
]);
export const propertyType = pgEnum("property_type", [
  "home",
  "guesthouse",
  "hotel",
  "resort",
  "restaurant",
  "hotel_group",
]);
export const membershipStatus = pgEnum("membership_status", ["active", "invited", "suspended"]);
export const tenantStatus = pgEnum("tenant_status", ["active", "suspended", "closed"]);
export const outletKind = pgEnum("outlet_kind", ["restaurant", "bar", "cafe", "room_service"]);

/** Global plan catalogue. Read-only for the app role. Money in paisa, rates in bps. */
export const plans = pgTable("plans", {
  code: planCode("code").primaryKey(),
  name: text("name").notNull(),
  pricePerRoomMonthPaisa: integer("price_per_room_month_paisa").notNull().default(0),
  activationFeePaisa: integer("activation_fee_paisa").notNull().default(0),
  bookingCommissionBps: integer("booking_commission_bps").notNull().default(0),
  // 0010 billing.
  unit: text("unit").$type<"room" | "outlet">().notNull().default("room"),
  launchPricePerRoomMonthPaisa: integer("launch_price_per_room_month_paisa"),
  launchEndsOn: date("launch_ends_on", { mode: "string" }),
  launchActivationFeePaisa: integer("launch_activation_fee_paisa"),
  minUnits: integer("min_units").notNull().default(1),
  maxUnits: integer("max_units"),
  discount6mBps: integer("discount_6m_bps").notNull().default(1000),
  discount12mBps: integer("discount_12m_bps").notNull().default(2500),
  isQuoteOnly: boolean("is_quote_only").notNull().default(false),
  isPublic: boolean("is_public").notNull().default(true),
  modules: text("modules")
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  isActive: boolean("is_active").notNull().default(true),
  sort: integer("sort").notNull().default(0),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const tenants = pgTable("tenants", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  status: tenantStatus("status").notNull().default("active"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const subscriptions = pgTable(
  "subscriptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    planCode: planCode("plan_code")
      .notNull()
      .references(() => plans.code),
    status: subscriptionStatus("status").notNull().default("trial"),
    roomCount: integer("room_count").notNull().default(0),
    customFeatures: text("custom_features")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    currentPeriodStart: timestamp("current_period_start", { withTimezone: true }),
    currentPeriodEnd: timestamp("current_period_end", { withTimezone: true }),
    trialEndsAt: timestamp("trial_ends_at", { withTimezone: true }),
    // 0010 billing.
    termMonths: smallint("term_months").notNull().default(1),
    billedUnits: integer("billed_units").notNull().default(1),
    unitPricePaisa: integer("unit_price_paisa"),
    recurringPaisa: bigint("recurring_paisa", { mode: "number" }).notNull().default(0),
    activationPaidAt: timestamp("activation_paid_at", { withTimezone: true }),
    pendingPlanCode: planCode("pending_plan_code").references(() => plans.code),
    pendingUnits: integer("pending_units"),
    pendingTermMonths: smallint("pending_term_months"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique("subscriptions_tenant_uq").on(t.tenantId)],
);

export const properties = pgTable(
  "properties",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    type: propertyType("type").notNull(),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    address: text("address"),
    city: text("city"),
    country: text("country").notNull().default("BD"),
    phone: text("phone"),
    email: text("email"),
    timezone: text("timezone").notNull().default("Asia/Dhaka"),
    currency: text("currency").notNull().default("BDT"),
    vatBps: integer("vat_bps").notNull().default(1500),
    serviceChargeBps: integer("service_charge_bps").notNull().default(1000),
    // 0005: stay times, early/late fees, invoice rounding.
    checkInTime: text("check_in_time").notNull().default("14:00"),
    checkOutTime: text("check_out_time").notNull().default("12:00"),
    earlyCheckInFeeMode: text("early_check_in_fee_mode")
      .$type<"flat" | "percent_of_night">()
      .notNull()
      .default("percent_of_night"),
    earlyCheckInFeeValue: integer("early_check_in_fee_value").notNull().default(5000),
    lateCheckOutFeeMode: text("late_check_out_fee_mode")
      .$type<"flat" | "percent_of_night">()
      .notNull()
      .default("percent_of_night"),
    lateCheckOutFeeValue: integer("late_check_out_fee_value").notNull().default(5000),
    invoiceRoundingPaisa: integer("invoice_rounding_paisa").notNull().default(100),
    vatRegistrationNo: text("vat_registration_no"),
    /** A cashbox may close this far off expected before a manager PIN is needed (0006). */
    cashVarianceLimitPaisa: bigint("cash_variance_limit_paisa", { mode: "number" })
      .notNull()
      .default(50000),
    // 0009: the open business date (null until the first night audit), when
    // the audit runs (local HH:MM) and whether owners get the daily report.
    businessDate: date("business_date"),
    nightAuditTime: text("night_audit_time").notNull().default("02:00"),
    dailyReportEmail: boolean("daily_report_email").notNull().default(true),
    roomCount: integer("room_count").notNull().default(0),
    subdomain: text("subdomain").unique(),
    customDomain: text("custom_domain").unique(),
    onboardingStep: text("onboarding_step").notNull().default("type"),
    onboardingCompletedAt: timestamp("onboarding_completed_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("properties_tenant_slug_uq").on(t.tenantId, t.slug),
    index("properties_tenant_idx").on(t.tenantId),
  ],
);

export const outlets = pgTable(
  "outlets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    propertyId: uuid("property_id")
      .notNull()
      .references(() => properties.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    kind: outletKind("kind").notNull().default("restaurant"),
    isActive: boolean("is_active").notNull().default(true),
    // 0008 Restaurant & bar: NULL tax rates follow the property.
    serviceChargeBps: integer("service_charge_bps"),
    vatBps: integer("vat_bps"),
    waiterDiscountLimitBps: integer("waiter_discount_limit_bps").notNull().default(1000),
    qrOrdering: boolean("qr_ordering").notNull().default(true),
    kdsSound: boolean("kds_sound").notNull().default(true),
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("outlets_property_idx").on(t.tenantId, t.propertyId)],
);

/** Global permission catalogue. */
export const permissions = pgTable("permissions", {
  key: text("key").primaryKey(),
  description: text("description").notNull().default(""),
});

/** System roles have a null tenant_id and are visible to every tenant. */
export const roles = pgTable(
  "roles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    name: text("name").notNull(),
    isSystem: boolean("is_system").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [unique("roles_tenant_key_uq").on(t.tenantId, t.key).nullsNotDistinct()],
);

export const rolePermissions = pgTable(
  "role_permissions",
  {
    roleId: uuid("role_id")
      .notNull()
      .references(() => roles.id, { onDelete: "cascade" }),
    permissionKey: text("permission_key")
      .notNull()
      .references(() => permissions.key, { onDelete: "cascade" }),
    tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.roleId, t.permissionKey] })],
);

export const memberships = pgTable(
  "memberships",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    roleId: uuid("role_id")
      .notNull()
      .references(() => roles.id),
    /** Null = every property in the tenant. */
    propertyIds: uuid("property_ids").array(),
    status: membershipStatus("status").notNull().default("active"),
    invitedBy: text("invited_by").references(() => user.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("memberships_tenant_user_uq").on(t.tenantId, t.userId),
    index("memberships_user_idx").on(t.userId),
  ],
);

export const invitations = pgTable(
  "invitations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    email: text("email"),
    phoneNumber: text("phone_number"),
    name: text("name"),
    roleId: uuid("role_id")
      .notNull()
      .references(() => roles.id),
    propertyIds: uuid("property_ids").array(),
    tokenHash: text("token_hash").notNull().unique(),
    invitedBy: text("invited_by").references(() => user.id),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    acceptedBy: text("accepted_by").references(() => user.id),
    createdAt: createdAt(),
  },
  (t) => [index("invitations_tenant_idx").on(t.tenantId)],
);

/** Append-only. UPDATE and DELETE are revoked from the app role. */
export const auditLogs = pgTable(
  "audit_logs",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    tenantId: tenantId(),
    propertyId: uuid("property_id"),
    actorUserId: text("actor_user_id"),
    action: text("action").notNull(),
    entity: text("entity").notNull(),
    entityId: text("entity_id"),
    before: jsonb("before"),
    after: jsonb("after"),
    ip: text("ip"),
    userAgent: text("user_agent"),
    requestId: text("request_id"),
    createdAt: createdAt(),
  },
  (t) => [index("audit_logs_tenant_created_idx").on(t.tenantId, t.createdAt)],
);

export const idempotencyKeys = pgTable(
  "idempotency_keys",
  {
    tenantId: tenantId(),
    key: text("key").notNull(),
    method: text("method").notNull(),
    path: text("path").notNull(),
    requestHash: text("request_hash").notNull(),
    statusCode: integer("status_code"),
    responseBody: jsonb("response_body"),
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    createdAt: createdAt(),
    expiresAt: timestamp("expires_at", { withTimezone: true })
      .notNull()
      .default(sql`now() + interval '24 hours'`),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.key] })],
);
