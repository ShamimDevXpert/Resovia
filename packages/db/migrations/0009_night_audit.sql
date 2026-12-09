-- 0009 Night audit, business date and reports.
--
-- properties.business_date is the property's open business date. It only moves
-- when a night audit closes a day. NULL means no audit has run yet: the open
-- date is then the property's calendar date (see app.night_audit_due).
-- night_audit_runs holds one row per property and closed date: the row is the
-- idempotency key, so a second run for the same date returns the first result.

ALTER TABLE "properties"
  ADD COLUMN "business_date" date,
  ADD COLUMN "night_audit_time" text DEFAULT '02:00' NOT NULL,
  ADD COLUMN "daily_report_email" boolean DEFAULT true NOT NULL,
  ADD CONSTRAINT "properties_night_audit_time_ck" CHECK ("night_audit_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');

CREATE TYPE "public"."night_audit_status" AS ENUM('running', 'completed', 'failed');
CREATE TYPE "public"."night_audit_trigger" AS ENUM('schedule', 'manual');

CREATE TABLE "night_audit_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	-- The business date this run closes.
	"business_date" date NOT NULL,
	"status" "night_audit_status" DEFAULT 'running' NOT NULL,
	"trigger" "night_audit_trigger" NOT NULL,
	"triggered_by" text,
	"attempts" integer DEFAULT 1 NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"summary" jsonb,
	"error" text,
	"emailed_at" timestamp with time zone,
	"email_recipients" text[] DEFAULT '{}' NOT NULL,
	CONSTRAINT "night_audit_runs_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "night_audit_runs_date_uq" UNIQUE("tenant_id","property_id","business_date"),
	CONSTRAINT "night_audit_runs_finished_ck" CHECK (("status" = 'running') = ("finished_at" IS NULL)),
	CONSTRAINT "night_audit_runs_summary_ck" CHECK ("status" <> 'completed' OR "summary" IS NOT NULL)
);

ALTER TABLE "night_audit_runs" ADD CONSTRAINT "night_audit_runs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade;
ALTER TABLE "night_audit_runs" ADD CONSTRAINT "night_audit_runs_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE cascade;
CREATE INDEX "night_audit_runs_property_idx" ON "night_audit_runs" USING btree ("tenant_id","property_id","business_date" DESC);

-- Report and dashboard reads.
CREATE INDEX IF NOT EXISTS "folio_lines_service_date_idx" ON "folio_lines" USING btree ("tenant_id","property_id","service_date") WHERE "kind" = 'room';
CREATE INDEX IF NOT EXISTS "booking_rooms_stay_idx" ON "booking_rooms" USING btree ("tenant_id","property_id","check_in","check_out");
CREATE INDEX IF NOT EXISTS "pos_orders_settled_idx" ON "pos_orders" USING btree ("tenant_id","property_id","settled_at") WHERE "status" = 'settled';
CREATE INDEX IF NOT EXISTS "bookings_created_idx" ON "bookings" USING btree ("tenant_id","property_id","created_at");

ALTER TABLE "night_audit_runs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "night_audit_runs" FORCE ROW LEVEL SECURITY;
CREATE POLICY "night_audit_runs_isolation" ON "night_audit_runs"
  USING (tenant_id = app.current_tenant_id()) WITH CHECK (tenant_id = app.current_tenant_id());
-- A run is claimed, then completed or failed; never deleted.
GRANT SELECT, INSERT, UPDATE ON night_audit_runs TO resovia_app;

-- The scheduler runs before any tenant is chosen. This SECURITY DEFINER lookup
-- returns only what the scheduler needs to send one event per due property:
-- ids, the date to close and nothing else. Everything after runs under RLS.
-- A property is due when its local clock has passed night_audit_time on the
-- day after the date to close, and that date has no completed run.
CREATE OR REPLACE FUNCTION app.night_audit_due(p_now timestamptz)
RETURNS TABLE (tenant_id uuid, property_id uuid, business_date date)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH p AS (
    SELECT pr.tenant_id, pr.id, pr.night_audit_time,
           (p_now AT TIME ZONE pr.timezone) AS local_now,
           coalesce(pr.business_date, (p_now AT TIME ZONE pr.timezone)::date - 1) AS closing
    FROM properties pr
    JOIN tenants t ON t.id = pr.tenant_id
    WHERE t.status = 'active' AND pr.onboarding_completed_at IS NOT NULL
  )
  SELECT p.tenant_id, p.id, p.closing
  FROM p
  WHERE p.local_now >= (p.closing + 1) + p.night_audit_time::time
    AND NOT EXISTS (
      SELECT 1 FROM night_audit_runs r
      WHERE r.tenant_id = p.tenant_id AND r.property_id = p.id
        AND r.business_date = p.closing AND r.status = 'completed'
    )
$$;
REVOKE ALL ON FUNCTION app.night_audit_due(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.night_audit_due(timestamptz) TO resovia_app;
