-- 0014 Resovia Staff app: self check-in with location, push devices and the
-- push outbox. Tables mirror src/schema/mobile.ts and src/schema/staff.ts;
-- CHECKs, RLS and grants are hand-written below.

/* ---------- self check-in ---------- */

-- Staff check themselves in and out from the app ("self").
ALTER TABLE "attendance_records" DROP CONSTRAINT "attendance_records_source_ck";
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_source_ck"
  CHECK ("source" IN ('manual','bulk','correction','leave','self'));
-- Where the phone was: {lat, lng, accuracyM, distanceM, inside, deviceAt, queued}.
ALTER TABLE "attendance_records" ADD COLUMN "check_in_location" jsonb;
ALTER TABLE "attendance_records" ADD COLUMN "check_out_location" jsonb;

-- Per property: whether staff may check themselves in, and the fence around the property.
ALTER TABLE "hr_settings" ADD COLUMN "self_check_in" boolean DEFAULT true NOT NULL;
ALTER TABLE "hr_settings" ADD COLUMN "fence_lat" double precision;
ALTER TABLE "hr_settings" ADD COLUMN "fence_lng" double precision;
ALTER TABLE "hr_settings" ADD COLUMN "fence_radius_m" integer DEFAULT 200 NOT NULL;
ALTER TABLE "hr_settings" ADD COLUMN "outside_fence" text DEFAULT 'flag' NOT NULL;
ALTER TABLE "hr_settings" ADD COLUMN "require_location" boolean DEFAULT true NOT NULL;
ALTER TABLE "hr_settings" ADD CONSTRAINT "hr_settings_fence_ck"
  CHECK (("fence_lat" IS NULL) = ("fence_lng" IS NULL)
    AND ("fence_lat" IS NULL OR ("fence_lat" BETWEEN -90 AND 90 AND "fence_lng" BETWEEN -180 AND 180)));
ALTER TABLE "hr_settings" ADD CONSTRAINT "hr_settings_fence_radius_ck"
  CHECK ("fence_radius_m" BETWEEN 25 AND 5000);
ALTER TABLE "hr_settings" ADD CONSTRAINT "hr_settings_outside_fence_ck"
  CHECK ("outside_fence" IN ('flag','refuse'));

/* ---------- push ---------- */

CREATE TABLE "push_devices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"token" text NOT NULL,
	"platform" text NOT NULL,
	"locale" text DEFAULT 'en' NOT NULL,
	"app_version" text,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"disabled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "push_devices_token_uq" UNIQUE("tenant_id","token"),
	CONSTRAINT "push_devices_platform_ck" CHECK ("platform" IN ('ios','android','web')),
	CONSTRAINT "push_devices_locale_ck" CHECK ("locale" IN ('en','bn')),
	CONSTRAINT "push_devices_token_ck" CHECK (length("token") BETWEEN 10 AND 300)
);
CREATE INDEX "push_devices_user_idx" ON "push_devices" USING btree ("tenant_id","user_id");
ALTER TABLE "push_devices" ADD CONSTRAINT "push_devices_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade;
ALTER TABLE "push_devices" ADD CONSTRAINT "push_devices_user_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade;

-- Written in the same transaction as the change it announces; a sender
-- delivers it after commit (and a cron retries). Rows are never deleted.
CREATE TABLE "push_outbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"property_id" uuid,
	"user_id" text NOT NULL,
	"kind" text NOT NULL,
	"params" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	CONSTRAINT "push_outbox_status_ck" CHECK ("status" IN ('pending','sent','failed','no_device')),
	CONSTRAINT "push_outbox_attempts_ck" CHECK ("attempts" >= 0)
);
CREATE INDEX "push_outbox_pending_idx" ON "push_outbox" USING btree ("tenant_id","created_at") WHERE "status" = 'pending';
ALTER TABLE "push_outbox" ADD CONSTRAINT "push_outbox_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade;
ALTER TABLE "push_outbox" ADD CONSTRAINT "push_outbox_property_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE cascade;
ALTER TABLE "push_outbox" ADD CONSTRAINT "push_outbox_user_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['push_devices','push_outbox']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (tenant_id = app.current_tenant_id()) WITH CHECK (tenant_id = app.current_tenant_id())',
      t || '_isolation', t);
  END LOOP;
END $$;

-- A phone signs out or a token goes stale: its device row is removed.
GRANT SELECT, INSERT, UPDATE, DELETE ON push_devices TO resovia_app;
GRANT SELECT, INSERT, UPDATE ON push_outbox TO resovia_app;

-- The push sender runs before any tenant is chosen. This lookup returns only
-- the ids of tenants with notifications waiting; sending runs under RLS.
CREATE OR REPLACE FUNCTION app.push_pending_tenants(p_max_attempts integer)
RETURNS TABLE (tenant_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT DISTINCT o.tenant_id FROM push_outbox o
  WHERE o.status = 'pending' AND o.attempts < p_max_attempts
$$;
REVOKE ALL ON FUNCTION app.push_pending_tenants(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.push_pending_tenants(integer) TO resovia_app;
