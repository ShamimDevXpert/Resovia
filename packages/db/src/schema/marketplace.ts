import type { PaymentChoice } from "@resovia/core/marketplace";
import {
  bigint,
  boolean,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { user } from "./auth";
import { bookingSource } from "./bookings";
import { planCode, properties, tenants } from "./tenancy";

/*
 * Marketplace and Guest app (migration 0015). The SQL adds the CHECKs,
 * composite foreign keys, RLS, grants and the SECURITY DEFINER lookups.
 */

const ts = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => ts("created_at").notNull().defaultNow();
const updatedAt = () => ts("updated_at").notNull().defaultNow();
const tenantId = () =>
  uuid("tenant_id")
    .notNull()
    .references(() => tenants.id, { onDelete: "cascade" });
const propertyId = () =>
  uuid("property_id")
    .notNull()
    .references(() => properties.id, { onDelete: "cascade" });

export const marketplaceListings = pgTable(
  "marketplace_listings",
  {
    tenantId: tenantId(),
    propertyId: propertyId(),
    isListed: boolean("is_listed").notNull().default(false),
    area: text("area"),
    depositBps: integer("deposit_bps").notNull().default(3000),
    allowPartial: boolean("allow_partial").notNull().default(true),
    listedAt: ts("listed_at"),
    updatedBy: text("updated_by"),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ name: "marketplace_listings_pk", columns: [t.tenantId, t.propertyId] })],
);

export const guestAccounts = pgTable("guest_accounts", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  fullName: text("full_name").notNull(),
  phone: text("phone"),
  email: text("email"),
  locale: text("locale").$type<"en" | "bn">().notNull().default("en"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export type MarketplacePaymentState =
  "awaiting_payment" | "paid" | "expired" | "cancelled" | "property_confirmed";

export const marketplaceBookings = pgTable(
  "marketplace_bookings",
  {
    tenantId: tenantId(),
    propertyId: propertyId(),
    bookingId: uuid("booking_id").notNull(),
    accountUserId: text("account_user_id").references(() => user.id, { onDelete: "set null" }),
    paymentChoice: text("payment_choice").$type<PaymentChoice>().notNull(),
    depositBps: integer("deposit_bps").notNull(),
    stayTotalPaisa: bigint("stay_total_paisa", { mode: "number" }).notNull(),
    dueNowPaisa: bigint("due_now_paisa", { mode: "number" }).notNull(),
    paymentState: text("payment_state")
      .$type<MarketplacePaymentState>()
      .notNull()
      .default("awaiting_payment"),
    holdExpiresAt: ts("hold_expires_at").notNull(),
    paidAt: ts("paid_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ name: "marketplace_bookings_pk", columns: [t.tenantId, t.bookingId] })],
);

export type OnlinePaymentStatus = "pending" | "succeeded" | "failed" | "cancelled" | "expired";
export type OnlinePaymentMethod = "any" | "bkash" | "nagad" | "card";

export const onlinePayments = pgTable("online_payments", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: tenantId(),
  propertyId: propertyId(),
  bookingId: uuid("booking_id").notNull(),
  tranId: text("tran_id").notNull().unique("online_payments_tran_uq"),
  accountUserId: text("account_user_id").references(() => user.id, { onDelete: "set null" }),
  paymentChoice: text("payment_choice").$type<PaymentChoice>().notNull(),
  amountPaisa: bigint("amount_paisa", { mode: "number" }).notNull(),
  method: text("method").$type<OnlinePaymentMethod>().notNull().default("any"),
  gateway: text("gateway").notNull(),
  status: text("status").$type<OnlinePaymentStatus>().notNull().default("pending"),
  gatewayRef: text("gateway_ref"),
  cardType: text("card_type"),
  raw: jsonb("raw"),
  paymentId: uuid("payment_id"),
  createdAt: createdAt(),
  settledAt: ts("settled_at"),
});

export const bookingCommissions = pgTable("booking_commissions", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: tenantId(),
  propertyId: propertyId(),
  bookingId: uuid("booking_id").notNull(),
  kind: text("kind").$type<"accrual" | "reversal">().notNull(),
  source: bookingSource("source").notNull(),
  planCode: planCode("plan_code").notNull(),
  rateBps: integer("rate_bps").notNull(),
  basePaisa: bigint("base_paisa", { mode: "number" }).notNull(),
  amountPaisa: bigint("amount_paisa", { mode: "number" }).notNull(),
  reversesId: uuid("reverses_id"),
  createdBy: text("created_by").notNull(),
  createdAt: createdAt(),
});
