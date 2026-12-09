import type { PushKind, PushLocale, PushParams } from "@resovia/core/mobile";
import { integer, jsonb, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { user } from "./auth";
import { properties, tenants } from "./tenancy";

/*
 * Resovia Staff app (migration 0014): phones registered for push, and the
 * outbox of notifications written in the same transaction as the change.
 */

export type PushPlatform = "ios" | "android" | "web";
export type PushStatus = "pending" | "sent" | "failed" | "no_device";

export const pushDevices = pgTable(
  "push_devices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    token: text("token").notNull(),
    platform: text("platform").$type<PushPlatform>().notNull(),
    locale: text("locale").$type<PushLocale>().notNull().default("en"),
    appVersion: text("app_version"),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    disabledAt: timestamp("disabled_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("push_devices_token_uq").on(t.tenantId, t.token)],
);

export const pushOutbox = pgTable("push_outbox", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id")
    .notNull()
    .references(() => tenants.id, { onDelete: "cascade" }),
  propertyId: uuid("property_id").references(() => properties.id, { onDelete: "cascade" }),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  kind: text("kind").$type<PushKind>().notNull(),
  params: jsonb("params").$type<PushParams>().notNull().default({}),
  data: jsonb("data").$type<Record<string, string>>().notNull().default({}),
  status: text("status").$type<PushStatus>().notNull().default("pending"),
  attempts: integer("attempts").notNull().default(0),
  lastError: text("last_error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  sentAt: timestamp("sent_at", { withTimezone: true }),
});
