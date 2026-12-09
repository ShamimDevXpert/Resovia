-- 0011 Team & HR.
-- Staff profiles sit on top of memberships (a profile may have no login),
-- departments, the Easy / Full HR switch per property, shifts and the weekly
-- schedule, daily attendance with corrections, leave types and requests.
-- Tables mirror src/schema/staff.ts; CHECKs, the leave overlap exclusion, RLS
-- and grants are hand-written below. (0010 is SaaS billing.)

CREATE TABLE "hr_settings" (
	"tenant_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"mode" text DEFAULT 'easy' NOT NULL,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hr_settings_pk" PRIMARY KEY("tenant_id","property_id"),
	CONSTRAINT "hr_settings_mode_ck" CHECK ("mode" IN ('easy','full'))
);

CREATE TABLE "departments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"name_bn" text,
	"sort" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "departments_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "departments_name_ck" CHECK (length(trim("name")) BETWEEN 1 AND 80)
);
CREATE UNIQUE INDEX "departments_name_uq" ON "departments" USING btree ("tenant_id", lower("name"));

CREATE TABLE "shifts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"name" text NOT NULL,
	"start_time" text NOT NULL,
	"end_time" text NOT NULL,
	"grace_minutes" smallint DEFAULT 10 NOT NULL,
	"color" text DEFAULT 'info' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shifts_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "shifts_name_ck" CHECK (length(trim("name")) BETWEEN 1 AND 60),
	CONSTRAINT "shifts_start_ck" CHECK ("start_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
	CONSTRAINT "shifts_end_ck" CHECK ("end_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
	CONSTRAINT "shifts_length_ck" CHECK ("start_time" <> "end_time"),
	CONSTRAINT "shifts_grace_ck" CHECK ("grace_minutes" BETWEEN 0 AND 180),
	CONSTRAINT "shifts_color_ck" CHECK ("color" IN ('info','success','warning','accent','neutral','danger'))
);
CREATE UNIQUE INDEX "shifts_name_uq" ON "shifts" USING btree ("tenant_id","property_id", lower("name"));

CREATE TABLE "staff_profiles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" text,
	"employee_code" text NOT NULL,
	"full_name" text NOT NULL,
	"phone" text,
	"department_id" uuid,
	"designation" text,
	"property_id" uuid,
	"employment_type" text DEFAULT 'full_time' NOT NULL,
	"joined_on" date,
	"left_on" date,
	"status" text DEFAULT 'active' NOT NULL,
	"salary_basis" text DEFAULT 'monthly' NOT NULL,
	"base_salary_paisa" bigint DEFAULT 0 NOT NULL,
	"default_shift_id" uuid,
	"weekly_off" smallint[] DEFAULT '{5}' NOT NULL,
	"notes" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "staff_profiles_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "staff_profiles_code_uq" UNIQUE("tenant_id","employee_code"),
	CONSTRAINT "staff_profiles_name_ck" CHECK (length(trim("full_name")) BETWEEN 1 AND 120),
	CONSTRAINT "staff_profiles_code_ck" CHECK (length(trim("employee_code")) BETWEEN 1 AND 20),
	CONSTRAINT "staff_profiles_type_ck" CHECK ("employment_type" IN ('full_time','part_time','contract','daily')),
	CONSTRAINT "staff_profiles_status_ck" CHECK ("status" IN ('active','inactive')),
	CONSTRAINT "staff_profiles_basis_ck" CHECK ("salary_basis" IN ('monthly','daily')),
	CONSTRAINT "staff_profiles_salary_ck" CHECK ("base_salary_paisa" >= 0),
	CONSTRAINT "staff_profiles_dates_ck" CHECK ("left_on" IS NULL OR "joined_on" IS NULL OR "left_on" >= "joined_on"),
	CONSTRAINT "staff_profiles_weekly_off_ck" CHECK ("weekly_off" <@ ARRAY[0,1,2,3,4,5,6]::smallint[])
);
-- One profile per login per tenant; people without a login have a null user_id.
CREATE UNIQUE INDEX "staff_profiles_user_uq" ON "staff_profiles" USING btree ("tenant_id","user_id") WHERE "user_id" IS NOT NULL;
CREATE INDEX "staff_profiles_department_idx" ON "staff_profiles" USING btree ("tenant_id","department_id");

CREATE TABLE "shift_schedule" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"staff_id" uuid NOT NULL,
	"work_date" date NOT NULL,
	"shift_id" uuid,
	"is_off" boolean DEFAULT false NOT NULL,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shift_schedule_day_uq" UNIQUE("tenant_id","staff_id","work_date"),
	CONSTRAINT "shift_schedule_shape_ck" CHECK (("is_off" AND "shift_id" IS NULL) OR (NOT "is_off" AND "shift_id" IS NOT NULL))
);
CREATE INDEX "shift_schedule_week_idx" ON "shift_schedule" USING btree ("tenant_id","property_id","work_date");

CREATE TABLE "attendance_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"staff_id" uuid NOT NULL,
	"work_date" date NOT NULL,
	"status" text NOT NULL,
	"check_in_at" timestamp with time zone,
	"check_out_at" timestamp with time zone,
	"shift_id" uuid,
	"late_minutes" integer DEFAULT 0 NOT NULL,
	"source" text DEFAULT 'manual' NOT NULL,
	"note" text,
	"corrected" boolean DEFAULT false NOT NULL,
	"marked_by" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attendance_records_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "attendance_records_day_uq" UNIQUE("tenant_id","staff_id","work_date"),
	CONSTRAINT "attendance_records_status_ck" CHECK ("status" IN ('present','half_day','absent','leave','off')),
	CONSTRAINT "attendance_records_source_ck" CHECK ("source" IN ('manual','bulk','correction','leave')),
	CONSTRAINT "attendance_records_times_ck" CHECK ("status" IN ('present','half_day') OR ("check_in_at" IS NULL AND "check_out_at" IS NULL)),
	CONSTRAINT "attendance_records_order_ck" CHECK ("check_out_at" IS NULL OR "check_in_at" IS NULL OR "check_out_at" > "check_in_at"),
	CONSTRAINT "attendance_records_late_ck" CHECK ("late_minutes" >= 0)
);
CREATE INDEX "attendance_records_day_idx" ON "attendance_records" USING btree ("tenant_id","property_id","work_date");

CREATE TABLE "attendance_corrections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"staff_id" uuid NOT NULL,
	"work_date" date NOT NULL,
	"attendance_id" uuid,
	"status" text DEFAULT 'pending' NOT NULL,
	"requested_status" text NOT NULL,
	"requested_check_in" text,
	"requested_check_out" text,
	"reason" text NOT NULL,
	"before" jsonb,
	"requested_by" text NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	CONSTRAINT "attendance_corrections_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "attendance_corrections_status_ck" CHECK ("status" IN ('pending','approved','rejected')),
	CONSTRAINT "attendance_corrections_requested_ck" CHECK ("requested_status" IN ('present','half_day','absent','leave','off')),
	CONSTRAINT "attendance_corrections_in_ck" CHECK ("requested_check_in" IS NULL OR "requested_check_in" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
	CONSTRAINT "attendance_corrections_out_ck" CHECK ("requested_check_out" IS NULL OR "requested_check_out" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
	CONSTRAINT "attendance_corrections_reason_ck" CHECK (length(trim("reason")) BETWEEN 1 AND 500),
	CONSTRAINT "attendance_corrections_decided_ck" CHECK (("status" = 'pending') = ("decided_at" IS NULL))
);
-- One open request per person per day.
CREATE UNIQUE INDEX "attendance_corrections_pending_uq" ON "attendance_corrections"
  USING btree ("tenant_id","staff_id","work_date") WHERE "status" = 'pending';
CREATE INDEX "attendance_corrections_list_idx" ON "attendance_corrections" USING btree ("tenant_id","property_id","status");

CREATE TABLE "leave_types" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"name_bn" text,
	"paid" boolean DEFAULT true NOT NULL,
	"annual_days" smallint DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "leave_types_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "leave_types_code_uq" UNIQUE("tenant_id","code"),
	CONSTRAINT "leave_types_days_ck" CHECK ("annual_days" BETWEEN 0 AND 366)
);

CREATE TABLE "leave_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"staff_id" uuid NOT NULL,
	"leave_type_id" uuid NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"days" smallint NOT NULL,
	"reason" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"requested_by" text NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "leave_requests_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "leave_requests_range_ck" CHECK ("end_date" >= "start_date" AND "end_date" - "start_date" <= 90),
	CONSTRAINT "leave_requests_days_ck" CHECK ("days" >= 0),
	CONSTRAINT "leave_requests_status_ck" CHECK ("status" IN ('pending','approved','rejected','cancelled')),
	-- A person cannot hold two live requests for the same day.
	CONSTRAINT "leave_requests_no_overlap" EXCLUDE USING gist (
		"tenant_id" WITH =,
		"staff_id" WITH =,
		daterange("start_date","end_date",'[]') WITH &&
	) WHERE ("status" IN ('pending','approved'))
);
CREATE INDEX "leave_requests_list_idx" ON "leave_requests" USING btree ("tenant_id","property_id","status");
CREATE INDEX "leave_requests_staff_idx" ON "leave_requests" USING btree ("tenant_id","staff_id","start_date");

-- Foreign keys. Child rows use composite (tenant_id, id) targets so a row can
-- never point into another tenant.
ALTER TABLE "hr_settings" ADD CONSTRAINT "hr_settings_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade;
ALTER TABLE "hr_settings" ADD CONSTRAINT "hr_settings_property_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE cascade;
ALTER TABLE "departments" ADD CONSTRAINT "departments_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade;
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade;
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_property_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE cascade;
ALTER TABLE "staff_profiles" ADD CONSTRAINT "staff_profiles_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade;
ALTER TABLE "staff_profiles" ADD CONSTRAINT "staff_profiles_user_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE SET NULL;
ALTER TABLE "staff_profiles" ADD CONSTRAINT "staff_profiles_department_fk" FOREIGN KEY ("tenant_id","department_id") REFERENCES "public"."departments"("tenant_id","id") ON DELETE SET NULL ("department_id");
ALTER TABLE "staff_profiles" ADD CONSTRAINT "staff_profiles_property_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE SET NULL;
ALTER TABLE "staff_profiles" ADD CONSTRAINT "staff_profiles_shift_fk" FOREIGN KEY ("tenant_id","default_shift_id") REFERENCES "public"."shifts"("tenant_id","id") ON DELETE SET NULL ("default_shift_id");
ALTER TABLE "shift_schedule" ADD CONSTRAINT "shift_schedule_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade;
ALTER TABLE "shift_schedule" ADD CONSTRAINT "shift_schedule_property_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE cascade;
ALTER TABLE "shift_schedule" ADD CONSTRAINT "shift_schedule_staff_fk" FOREIGN KEY ("tenant_id","staff_id") REFERENCES "public"."staff_profiles"("tenant_id","id") ON DELETE cascade;
ALTER TABLE "shift_schedule" ADD CONSTRAINT "shift_schedule_shift_fk" FOREIGN KEY ("tenant_id","shift_id") REFERENCES "public"."shifts"("tenant_id","id") ON DELETE cascade;
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade;
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_property_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE cascade;
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_staff_fk" FOREIGN KEY ("tenant_id","staff_id") REFERENCES "public"."staff_profiles"("tenant_id","id") ON DELETE restrict;
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_shift_fk" FOREIGN KEY ("tenant_id","shift_id") REFERENCES "public"."shifts"("tenant_id","id") ON DELETE SET NULL ("shift_id");
ALTER TABLE "attendance_corrections" ADD CONSTRAINT "attendance_corrections_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade;
ALTER TABLE "attendance_corrections" ADD CONSTRAINT "attendance_corrections_property_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE cascade;
ALTER TABLE "attendance_corrections" ADD CONSTRAINT "attendance_corrections_staff_fk" FOREIGN KEY ("tenant_id","staff_id") REFERENCES "public"."staff_profiles"("tenant_id","id") ON DELETE restrict;
ALTER TABLE "attendance_corrections" ADD CONSTRAINT "attendance_corrections_record_fk" FOREIGN KEY ("tenant_id","attendance_id") REFERENCES "public"."attendance_records"("tenant_id","id") ON DELETE SET NULL ("attendance_id");
ALTER TABLE "leave_types" ADD CONSTRAINT "leave_types_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade;
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade;
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_property_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE cascade;
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_staff_fk" FOREIGN KEY ("tenant_id","staff_id") REFERENCES "public"."staff_profiles"("tenant_id","id") ON DELETE restrict;
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_type_fk" FOREIGN KEY ("tenant_id","leave_type_id") REFERENCES "public"."leave_types"("tenant_id","id") ON DELETE restrict;

-- Row level security: same policy shape as 0001.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['hr_settings','departments','shifts','staff_profiles','shift_schedule',
    'attendance_records','attendance_corrections','leave_types','leave_requests']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (tenant_id = app.current_tenant_id()) WITH CHECK (tenant_id = app.current_tenant_id())',
      t || '_isolation', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE ON hr_settings, departments, shifts, staff_profiles, leave_types TO resovia_app;
-- A schedule cell can be cleared back to the default.
GRANT SELECT, INSERT, UPDATE, DELETE ON shift_schedule TO resovia_app;
-- Attendance, corrections and leave are never deleted: history stays complete.
GRANT SELECT, INSERT, UPDATE ON attendance_records, attendance_corrections, leave_requests TO resovia_app;
