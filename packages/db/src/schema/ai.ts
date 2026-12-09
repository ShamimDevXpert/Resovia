import type { BriefNumbers, DraftKind, DraftProblem, DraftStatus } from "@resovia/core/ai";
import {
  date,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { user } from "./auth";
import { properties, tenants } from "./tenancy";

/*
 * Resovia AI (migration 0016). ai_calls and ai_draft_events are append-only;
 * a decided draft never changes again (trigger ai_drafts_final).
 */

export type AiCallKind = "ask" | "guest_reply" | "receipt" | "docs";
export type AiCallOutcome = "ok" | "refused" | "error" | "limit";
export type AiDraftSource = "chat" | "guest_chat" | "receipt";
export type AiDraftEvent = "created" | "edited" | "approved" | "rejected" | "failed";
export type AiTraceStep = { tool: string; ok: boolean; denied?: boolean };

const tenantId = () =>
  uuid("tenant_id")
    .notNull()
    .references(() => tenants.id, { onDelete: "cascade" });

export const aiConversations = pgTable("ai_conversations", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: tenantId(),
  propertyId: uuid("property_id")
    .notNull()
    .references(() => properties.id, { onDelete: "cascade" }),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  language: text("language").$type<"en" | "bn" | "banglish">().notNull().default("en"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }).notNull().defaultNow(),
});

export const aiCalls = pgTable("ai_calls", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: tenantId(),
  propertyId: uuid("property_id").references(() => properties.id, { onDelete: "set null" }),
  userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
  conversationId: uuid("conversation_id"),
  kind: text("kind").$type<AiCallKind>().notNull(),
  provider: text("provider").notNull(),
  model: text("model").notNull(),
  inputTokens: integer("input_tokens").notNull().default(0),
  outputTokens: integer("output_tokens").notNull().default(0),
  cacheReadTokens: integer("cache_read_tokens").notNull().default(0),
  cacheWriteTokens: integer("cache_write_tokens").notNull().default(0),
  latencyMs: integer("latency_ms").notNull().default(0),
  stopReason: text("stop_reason"),
  tools: text("tools").array().notNull().default([]),
  deniedTools: text("denied_tools").array().notNull().default([]),
  outcome: text("outcome").$type<AiCallOutcome>().notNull(),
  errorCode: text("error_code"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const aiMessages = pgTable("ai_messages", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: tenantId(),
  conversationId: uuid("conversation_id").notNull(),
  role: text("role").$type<"user" | "assistant">().notNull(),
  content: text("content").notNull(),
  trace: jsonb("trace").$type<AiTraceStep[]>().notNull().default([]),
  aiCallId: uuid("ai_call_id").references(() => aiCalls.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const aiDrafts = pgTable("ai_drafts", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: tenantId(),
  propertyId: uuid("property_id")
    .notNull()
    .references(() => properties.id, { onDelete: "cascade" }),
  kind: text("kind").$type<DraftKind>().notNull(),
  status: text("status").$type<DraftStatus>().notNull().default("pending"),
  source: text("source").$type<AiDraftSource>().notNull(),
  summary: text("summary").notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  flags: text("flags").array().notNull().default([]),
  problems: jsonb("problems").$type<DraftProblem[]>().notNull().default([]),
  extracted: jsonb("extracted").$type<Record<string, unknown>>(),
  bookingId: uuid("booking_id"),
  conversationId: uuid("conversation_id"),
  aiCallId: uuid("ai_call_id").references(() => aiCalls.id, { onDelete: "set null" }),
  receiptKey: text("receipt_key"),
  createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  decidedBy: text("decided_by").references(() => user.id, { onDelete: "set null" }),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  resultEntity: text("result_entity"),
  resultId: text("result_id"),
  error: text("error"),
  version: integer("version").notNull().default(1),
});

export const aiDraftEvents = pgTable("ai_draft_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: tenantId(),
  draftId: uuid("draft_id").notNull(),
  event: text("event").$type<AiDraftEvent>().notNull(),
  actorUserId: text("actor_user_id").references(() => user.id, { onDelete: "set null" }),
  payload: jsonb("payload").$type<Record<string, unknown>>(),
  note: text("note"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const aiBriefs = pgTable(
  "ai_briefs",
  {
    tenantId: tenantId(),
    propertyId: uuid("property_id")
      .notNull()
      .references(() => properties.id, { onDelete: "cascade" }),
    businessDate: date("business_date").notNull(),
    numbers: jsonb("numbers").$type<BriefNumbers>().notNull(),
    builtAt: timestamp("built_at", { withTimezone: true }).notNull().defaultNow(),
    builtBy: text("built_by"),
  },
  (t) => [
    primaryKey({ name: "ai_briefs_pk", columns: [t.tenantId, t.propertyId, t.businessDate] }),
  ],
);
