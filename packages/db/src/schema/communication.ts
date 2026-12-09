import type {
  DeliveryStatus,
  MessageChannel,
  MessageEvent,
  MessageLocale,
} from "@resovia/core/messaging";
import type { SiteContent } from "@resovia/core/website";
import {
  bigserial,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { properties, tenants } from "./tenancy";

/*
 * Communication Center, Guests & Chat and Website Management (migration 0013).
 * The SQL file adds the CHECKs, composite foreign keys, RLS, grants and the
 * SECURITY DEFINER lookups the public pages use before a tenant is known.
 */

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();
const ts = (name: string) => timestamp(name, { withTimezone: true });
const tenantId = () =>
  uuid("tenant_id")
    .notNull()
    .references(() => tenants.id, { onDelete: "cascade" });
const propertyId = () =>
  uuid("property_id")
    .notNull()
    .references(() => properties.id, { onDelete: "cascade" });

export type DeliveryKind = MessageEvent | "manual";

export const communicationSettings = pgTable(
  "communication_settings",
  {
    tenantId: tenantId(),
    propertyId: propertyId(),
    defaultLocale: text("default_locale").$type<MessageLocale>().notNull().default("en"),
    updatedBy: text("updated_by"),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ name: "communication_settings_pk", columns: [t.tenantId, t.propertyId] })],
);

export const messageTemplates = pgTable(
  "message_templates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    event: text("event").$type<MessageEvent>().notNull(),
    channel: text("channel").$type<MessageChannel>().notNull(),
    locale: text("locale").$type<MessageLocale>().notNull(),
    subject: text("subject"),
    body: text("body").notNull(),
    updatedBy: text("updated_by"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("message_templates_key_uq").on(t.tenantId, t.propertyId, t.event, t.channel, t.locale),
  ],
);

export const messageAutomations = pgTable(
  "message_automations",
  {
    tenantId: tenantId(),
    propertyId: propertyId(),
    event: text("event").$type<MessageEvent>().notNull(),
    enabled: boolean("enabled").notNull().default(false),
    channels: text("channels").array().$type<MessageChannel[]>().notNull(),
    offset: integer("offset_value").notNull().default(0),
    sendTime: text("send_time").notNull().default("10:00"),
    /** Stays before this instant never get this message (no blast of history). */
    enabledAt: ts("enabled_at"),
    updatedBy: text("updated_by"),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ name: "message_automations_pk", columns: [t.tenantId, t.propertyId, t.event] }),
  ],
);

export const messageDeliveries = pgTable(
  "message_deliveries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    bookingId: uuid("booking_id"),
    guestId: uuid("guest_id"),
    kind: text("kind").$type<DeliveryKind>().notNull(),
    channel: text("channel").$type<MessageChannel>().notNull(),
    locale: text("locale").$type<MessageLocale>().notNull(),
    toAddress: text("to_address"),
    subject: text("subject"),
    body: text("body").notNull(),
    status: text("status").$type<DeliveryStatus>().notNull().default("queued"),
    /** Driver that handled it: "log" until a real provider is configured. */
    provider: text("provider"),
    providerMessageId: text("provider_message_id"),
    error: text("error"),
    dedupeKey: text("dedupe_key"),
    dueAt: ts("due_at").notNull().defaultNow(),
    attempts: smallint("attempts").notNull().default(0),
    sentAt: ts("sent_at"),
    createdBy: text("created_by"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("message_deliveries_dedupe_uq").on(t.tenantId, t.dedupeKey),
    index("message_deliveries_log_idx").on(t.tenantId, t.propertyId, t.createdAt),
    index("message_deliveries_booking_idx").on(t.tenantId, t.bookingId),
    index("message_deliveries_guest_idx").on(t.tenantId, t.guestId),
  ],
);

/** A guest's private link to their stay page and chat. */
export const guestPortalLinks = pgTable(
  "guest_portal_links",
  {
    tenantId: tenantId(),
    propertyId: propertyId(),
    bookingId: uuid("booking_id").notNull(),
    token: text("token").notNull().unique(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ name: "guest_portal_links_pk", columns: [t.tenantId, t.bookingId] })],
);

export type ChatSender = "guest" | "staff";

export const chatMessages = pgTable(
  "chat_messages",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    bookingId: uuid("booking_id").notNull(),
    sender: text("sender").$type<ChatSender>().notNull(),
    authorUserId: text("author_user_id"),
    body: text("body").notNull(),
    readByStaffAt: ts("read_by_staff_at"),
    readByGuestAt: ts("read_by_guest_at"),
    createdAt: createdAt(),
  },
  (t) => [
    index("chat_messages_booking_idx").on(t.tenantId, t.bookingId, t.id),
    index("chat_messages_inbox_idx").on(t.tenantId, t.propertyId, t.createdAt),
  ],
);

export const guestReviews = pgTable(
  "guest_reviews",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    bookingId: uuid("booking_id").notNull(),
    guestId: uuid("guest_id").notNull(),
    token: text("token").notNull().unique(),
    rating: smallint("rating"),
    comment: text("comment"),
    submittedAt: ts("submitted_at"),
    reply: text("reply"),
    repliedAt: ts("replied_at"),
    repliedBy: text("replied_by"),
    isPublished: boolean("is_published").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("guest_reviews_booking_uq").on(t.tenantId, t.bookingId),
    index("guest_reviews_property_idx").on(t.tenantId, t.propertyId, t.submittedAt),
  ],
);

export const websites = pgTable(
  "websites",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    propertyId: propertyId(),
    subdomain: text("subdomain").notNull().unique(),
    customDomain: text("custom_domain").unique(),
    domainToken: text("domain_token").notNull(),
    domainVerifiedAt: ts("domain_verified_at"),
    domainCheckedAt: ts("domain_checked_at"),
    draft: jsonb("draft").$type<SiteContent>().notNull(),
    published: jsonb("published").$type<SiteContent>(),
    publishedAt: ts("published_at"),
    isLive: boolean("is_live").notNull().default(false),
    version: integer("version").notNull().default(1),
    updatedBy: text("updated_by"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique("websites_property_uq").on(t.tenantId, t.propertyId)],
);
