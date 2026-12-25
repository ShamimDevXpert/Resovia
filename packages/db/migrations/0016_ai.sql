-- 0016 Resovia AI: chats, a log of every model call, drafts that need a
-- person's approval (with an append-only event log), and the daily brief.
-- Tables follow src/schema/ai.ts. ai_calls and ai_draft_events are
-- append-only: the app role may only SELECT and INSERT them.

CREATE TABLE "ai_conversations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE cascade,
	"property_id" uuid NOT NULL REFERENCES "properties"("id") ON DELETE cascade,
	"user_id" text NOT NULL REFERENCES "user"("id") ON DELETE cascade,
	"title" text NOT NULL,
	"language" text DEFAULT 'en' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_conversations_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "ai_conversations_language_ck" CHECK ("language" IN ('en','bn','banglish')),
	CONSTRAINT "ai_conversations_title_ck" CHECK (length("title") BETWEEN 1 AND 120)
);
CREATE INDEX "ai_conversations_user_idx" ON "ai_conversations" ("tenant_id","user_id","last_used_at");

CREATE TABLE "ai_calls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE cascade,
	"property_id" uuid REFERENCES "properties"("id") ON DELETE set null,
	"user_id" text REFERENCES "user"("id") ON DELETE set null,
	"conversation_id" uuid,
	"kind" text NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"cache_read_tokens" integer DEFAULT 0 NOT NULL,
	"cache_write_tokens" integer DEFAULT 0 NOT NULL,
	"latency_ms" integer DEFAULT 0 NOT NULL,
	"stop_reason" text,
	"tools" text[] DEFAULT '{}' NOT NULL,
	"denied_tools" text[] DEFAULT '{}' NOT NULL,
	"outcome" text NOT NULL,
	"error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_calls_kind_ck" CHECK ("kind" IN ('ask','guest_reply','receipt','docs')),
	CONSTRAINT "ai_calls_outcome_ck" CHECK ("outcome" IN ('ok','refused','error','limit')),
	CONSTRAINT "ai_calls_tokens_ck" CHECK ("input_tokens" >= 0 AND "output_tokens" >= 0 AND "cache_read_tokens" >= 0 AND "cache_write_tokens" >= 0 AND "latency_ms" >= 0)
);
CREATE INDEX "ai_calls_month_idx" ON "ai_calls" ("tenant_id","created_at");

CREATE TABLE "ai_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE cascade,
	"conversation_id" uuid NOT NULL,
	"role" text NOT NULL,
	"content" text NOT NULL,
	"trace" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"ai_call_id" uuid REFERENCES "ai_calls"("id") ON DELETE set null,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_messages_role_ck" CHECK ("role" IN ('user','assistant')),
	CONSTRAINT "ai_messages_content_ck" CHECK (length("content") <= 20000)
);
ALTER TABLE "ai_messages" ADD CONSTRAINT "ai_messages_conversation_fk" FOREIGN KEY ("tenant_id","conversation_id") REFERENCES "ai_conversations"("tenant_id","id") ON DELETE cascade;
CREATE INDEX "ai_messages_conversation_idx" ON "ai_messages" ("conversation_id","created_at");

CREATE TABLE "ai_drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE cascade,
	"property_id" uuid NOT NULL REFERENCES "properties"("id") ON DELETE cascade,
	"kind" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"source" text NOT NULL,
	"summary" text NOT NULL,
	"payload" jsonb NOT NULL,
	"flags" text[] DEFAULT '{}' NOT NULL,
	"problems" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"extracted" jsonb,
	"booking_id" uuid,
	"conversation_id" uuid,
	"ai_call_id" uuid REFERENCES "ai_calls"("id") ON DELETE set null,
	"receipt_key" text,
	"created_by" text REFERENCES "user"("id") ON DELETE set null,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_by" text REFERENCES "user"("id") ON DELETE set null,
	"decided_at" timestamp with time zone,
	"result_entity" text,
	"result_id" text,
	"error" text,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "ai_drafts_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "ai_drafts_kind_ck" CHECK ("kind" IN ('hk_task','maintenance_ticket','guest_reply','expense','stock_in')),
	CONSTRAINT "ai_drafts_status_ck" CHECK ("status" IN ('pending','approved','rejected','failed')),
	CONSTRAINT "ai_drafts_source_ck" CHECK ("source" IN ('chat','guest_chat','receipt')),
	CONSTRAINT "ai_drafts_summary_ck" CHECK (length("summary") BETWEEN 1 AND 200),
	CONSTRAINT "ai_drafts_decided_ck" CHECK (("status" = 'pending') = ("decided_at" IS NULL)),
	CONSTRAINT "ai_drafts_result_ck" CHECK ("status" <> 'approved' OR "result_id" IS NOT NULL)
);
CREATE INDEX "ai_drafts_inbox_idx" ON "ai_drafts" ("tenant_id","property_id","status","created_at");

-- A decided draft is final: approved, rejected and failed rows never change again.
CREATE OR REPLACE FUNCTION app.ai_drafts_final() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'pending' THEN
    RAISE EXCEPTION 'ai draft % is already %', OLD.id, OLD.status USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ai_drafts_final BEFORE UPDATE ON "ai_drafts" FOR EACH ROW EXECUTE FUNCTION app.ai_drafts_final();

CREATE TABLE "ai_draft_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE cascade,
	"draft_id" uuid NOT NULL,
	"event" text NOT NULL,
	"actor_user_id" text REFERENCES "user"("id") ON DELETE set null,
	"payload" jsonb,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_draft_events_event_ck" CHECK ("event" IN ('created','edited','approved','rejected','failed'))
);
ALTER TABLE "ai_draft_events" ADD CONSTRAINT "ai_draft_events_draft_fk" FOREIGN KEY ("tenant_id","draft_id") REFERENCES "ai_drafts"("tenant_id","id") ON DELETE cascade;
CREATE INDEX "ai_draft_events_draft_idx" ON "ai_draft_events" ("draft_id","created_at");

CREATE TABLE "ai_briefs" (
	"tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE cascade,
	"property_id" uuid NOT NULL REFERENCES "properties"("id") ON DELETE cascade,
	"business_date" date NOT NULL,
	"numbers" jsonb NOT NULL,
	"built_at" timestamp with time zone DEFAULT now() NOT NULL,
	"built_by" text,
	CONSTRAINT "ai_briefs_pk" PRIMARY KEY("tenant_id","property_id","business_date")
);

/* ---------- RLS ---------- */

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ai_conversations','ai_messages','ai_calls','ai_drafts','ai_draft_events','ai_briefs']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (tenant_id = app.current_tenant_id()) WITH CHECK (tenant_id = app.current_tenant_id())',
      t || '_isolation', t);
  END LOOP;
END $$;

-- Chats can be deleted (retention); messages go with them.
GRANT SELECT, INSERT, DELETE ON ai_conversations TO resovia_app;
GRANT UPDATE ("title", "language", "last_used_at") ON ai_conversations TO resovia_app;
GRANT SELECT, INSERT, DELETE ON ai_messages TO resovia_app;
-- Append-only logs.
GRANT SELECT, INSERT ON ai_calls TO resovia_app;
GRANT SELECT, INSERT ON ai_draft_events TO resovia_app;
GRANT SELECT, INSERT ON ai_drafts TO resovia_app;
GRANT UPDATE ("status", "summary", "payload", "flags", "problems", "updated_at", "decided_by", "decided_at", "result_entity", "result_id", "error", "version") ON ai_drafts TO resovia_app;
GRANT SELECT, INSERT, UPDATE ON ai_briefs TO resovia_app;

-- Which tenants have properties whose brief for the open business date is missing
-- (the Inngest job and the cron route use this before a tenant is known).
CREATE OR REPLACE FUNCTION app.ai_briefs_due() RETURNS TABLE(tenant_id uuid, property_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p.tenant_id, p.id FROM properties p
  WHERE p.business_date IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM ai_briefs b WHERE b.tenant_id = p.tenant_id AND b.property_id = p.id AND b.business_date = p.business_date)
$$;
REVOKE ALL ON FUNCTION app.ai_briefs_due() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.ai_briefs_due() TO resovia_app;
