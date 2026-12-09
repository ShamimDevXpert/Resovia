-- 0007 Housekeeping & maintenance.
-- Cleaning tasks with a checklist snapshot, checklist templates per task type,
-- and maintenance tickets that can put a room out of order (room_blocks).
-- Tables mirror src/schema/housekeeping.ts; CHECKs, partial indexes, RLS and
-- grants are hand-written below.

CREATE TYPE "public"."hk_task_type" AS ENUM('checkout', 'stay_over', 'deep_clean', 'touch_up');
CREATE TYPE "public"."hk_task_status" AS ENUM('pending', 'assigned', 'cleaning', 'awaiting_inspection', 'ready', 'cancelled');
CREATE TYPE "public"."hk_task_source" AS ENUM('checkout', 'night_audit', 'maintenance', 'manual');
CREATE TYPE "public"."maintenance_priority" AS ENUM('low', 'normal', 'high', 'urgent');
CREATE TYPE "public"."maintenance_status" AS ENUM('open', 'in_progress', 'resolved', 'cancelled');

CREATE TABLE "checklist_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"task_type" "hk_task_type" NOT NULL,
	"room_type_id" uuid,
	"name" text NOT NULL,
	"items" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "checklist_templates_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "checklist_templates_items_ck" CHECK (jsonb_typeof("items") = 'array' AND jsonb_array_length("items") <= 50)
);
-- One template per task type per property, optionally one more per room type.
CREATE UNIQUE INDEX "checklist_templates_scope_uq" ON "checklist_templates"
  USING btree ("tenant_id","property_id","task_type","room_type_id") NULLS NOT DISTINCT;

CREATE TABLE "hk_tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"room_id" uuid NOT NULL,
	"task_type" "hk_task_type" NOT NULL,
	"status" "hk_task_status" DEFAULT 'pending' NOT NULL,
	"source" "hk_task_source" NOT NULL,
	"source_id" uuid,
	"business_date" date NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"template_id" uuid,
	"note" text,
	"assigned_to" text,
	"assigned_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"inspected_at" timestamp with time zone,
	"inspected_by" text,
	"inspection_note" text,
	"fail_count" smallint DEFAULT 0 NOT NULL,
	"cancelled_at" timestamp with time zone,
	"created_by" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hk_tasks_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "hk_tasks_assigned_ck" CHECK ("status" NOT IN ('assigned') OR "assigned_to" IS NOT NULL),
	CONSTRAINT "hk_tasks_fail_count_ck" CHECK ("fail_count" >= 0)
);
-- A room has at most one open task: checkout replaces a stay-over, the night
-- audit skips rooms that already have one, and retries cannot duplicate.
CREATE UNIQUE INDEX "hk_tasks_one_open_per_room_uq" ON "hk_tasks"
  USING btree ("tenant_id","room_id")
  WHERE "status" IN ('pending','assigned','cleaning','awaiting_inspection');
CREATE INDEX "hk_tasks_board_idx" ON "hk_tasks" USING btree ("tenant_id","property_id","status","business_date");
CREATE INDEX "hk_tasks_history_idx" ON "hk_tasks" USING btree ("tenant_id","property_id","business_date");
CREATE INDEX "hk_tasks_assignee_idx" ON "hk_tasks" USING btree ("tenant_id","assigned_to") WHERE "assigned_to" IS NOT NULL;

CREATE TABLE "hk_task_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"position" smallint NOT NULL,
	"label" text NOT NULL,
	"done" boolean DEFAULT false NOT NULL,
	"done_by" text,
	"done_at" timestamp with time zone,
	CONSTRAINT "hk_task_items_position_uq" UNIQUE("task_id","position")
);
CREATE INDEX "hk_task_items_task_idx" ON "hk_task_items" USING btree ("tenant_id","task_id");

CREATE TABLE "maintenance_tickets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"number" text NOT NULL,
	"room_id" uuid,
	"location" text,
	"title" text NOT NULL,
	"description" text,
	"category" text DEFAULT 'other' NOT NULL,
	"priority" "maintenance_priority" DEFAULT 'normal' NOT NULL,
	"status" "maintenance_status" DEFAULT 'open' NOT NULL,
	"reported_by" text NOT NULL,
	"assigned_to" text,
	"room_block_id" uuid,
	"started_at" timestamp with time zone,
	"resolved_at" timestamp with time zone,
	"resolved_by" text,
	"resolution_note" text,
	"cancelled_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "maintenance_tickets_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "maintenance_tickets_number_uq" UNIQUE("tenant_id","property_id","number"),
	CONSTRAINT "maintenance_tickets_where_ck" CHECK ("room_id" IS NOT NULL OR coalesce(trim("location"), '') <> ''),
	CONSTRAINT "maintenance_tickets_title_ck" CHECK (length(trim("title")) BETWEEN 1 AND 200),
	CONSTRAINT "maintenance_tickets_category_ck" CHECK ("category" IN ('plumbing','electrical','ac','furniture','appliance','internet','other')),
	CONSTRAINT "maintenance_tickets_block_ck" CHECK ("room_block_id" IS NULL OR "room_id" IS NOT NULL)
);
CREATE INDEX "maintenance_tickets_board_idx" ON "maintenance_tickets" USING btree ("tenant_id","property_id","status");
CREATE INDEX "maintenance_tickets_room_idx" ON "maintenance_tickets" USING btree ("tenant_id","room_id");

-- Composite (tenant_id, id) target so a ticket can point at its block.
ALTER TABLE "room_blocks" ADD CONSTRAINT "room_blocks_tenant_id_uq" UNIQUE("tenant_id","id");

-- Ticket numbers come from the 0005 document counters.
ALTER TABLE "document_counters" DROP CONSTRAINT "document_counters_kind_ck";
ALTER TABLE "document_counters" ADD CONSTRAINT "document_counters_kind_ck" CHECK ("kind" IN ('invoice','receipt','maintenance'));

ALTER TABLE "checklist_templates" ADD CONSTRAINT "checklist_templates_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade;
ALTER TABLE "checklist_templates" ADD CONSTRAINT "checklist_templates_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE cascade;
ALTER TABLE "checklist_templates" ADD CONSTRAINT "checklist_templates_room_type_fk" FOREIGN KEY ("tenant_id","room_type_id") REFERENCES "public"."room_types"("tenant_id","id") ON DELETE cascade;
ALTER TABLE "hk_tasks" ADD CONSTRAINT "hk_tasks_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade;
ALTER TABLE "hk_tasks" ADD CONSTRAINT "hk_tasks_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE cascade;
ALTER TABLE "hk_tasks" ADD CONSTRAINT "hk_tasks_room_fk" FOREIGN KEY ("tenant_id","room_id") REFERENCES "public"."rooms"("tenant_id","id") ON DELETE cascade;
ALTER TABLE "hk_tasks" ADD CONSTRAINT "hk_tasks_template_fk" FOREIGN KEY ("tenant_id","template_id") REFERENCES "public"."checklist_templates"("tenant_id","id") ON DELETE SET NULL ("template_id");
ALTER TABLE "hk_task_items" ADD CONSTRAINT "hk_task_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade;
ALTER TABLE "hk_task_items" ADD CONSTRAINT "hk_task_items_task_fk" FOREIGN KEY ("tenant_id","task_id") REFERENCES "public"."hk_tasks"("tenant_id","id") ON DELETE cascade;
ALTER TABLE "maintenance_tickets" ADD CONSTRAINT "maintenance_tickets_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade;
ALTER TABLE "maintenance_tickets" ADD CONSTRAINT "maintenance_tickets_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE cascade;
ALTER TABLE "maintenance_tickets" ADD CONSTRAINT "maintenance_tickets_room_fk" FOREIGN KEY ("tenant_id","room_id") REFERENCES "public"."rooms"("tenant_id","id") ON DELETE restrict;
ALTER TABLE "maintenance_tickets" ADD CONSTRAINT "maintenance_tickets_block_fk" FOREIGN KEY ("tenant_id","room_block_id") REFERENCES "public"."room_blocks"("tenant_id","id") ON DELETE SET NULL ("room_block_id");

-- Row level security: same policy shape as 0001.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['checklist_templates','hk_tasks','hk_task_items','maintenance_tickets']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (tenant_id = app.current_tenant_id()) WITH CHECK (tenant_id = app.current_tenant_id())',
      t || '_isolation', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON checklist_templates TO resovia_app;
-- Tasks and tickets are cancelled, never deleted, so history stays complete.
GRANT SELECT, INSERT, UPDATE ON hk_tasks, hk_task_items, maintenance_tickets TO resovia_app;
