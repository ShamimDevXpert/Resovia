-- 0005 Check-in, folios and payments: property stay/billing settings, folios,
-- append-only folio lines, payment refunds as reversals, a minimal cashbox
-- session seam (the Cashbox module builds on it), invoices and document
-- counters. Money is paisa; rates are basis points.

-- Property stay and billing settings (vat_bps and service_charge_bps exist since 0000).
ALTER TABLE "properties"
  ADD COLUMN "check_in_time" text DEFAULT '14:00' NOT NULL,
  ADD COLUMN "check_out_time" text DEFAULT '12:00' NOT NULL,
  ADD COLUMN "early_check_in_fee_mode" text DEFAULT 'percent_of_night' NOT NULL,
  ADD COLUMN "early_check_in_fee_value" integer DEFAULT 5000 NOT NULL,
  ADD COLUMN "late_check_out_fee_mode" text DEFAULT 'percent_of_night' NOT NULL,
  ADD COLUMN "late_check_out_fee_value" integer DEFAULT 5000 NOT NULL,
  ADD COLUMN "invoice_rounding_paisa" integer DEFAULT 100 NOT NULL,
  ADD COLUMN "vat_registration_no" text,
  ADD CONSTRAINT "properties_stay_times_ck" CHECK ("check_in_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND "check_out_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  ADD CONSTRAINT "properties_fee_mode_ck" CHECK ("early_check_in_fee_mode" IN ('flat','percent_of_night') AND "late_check_out_fee_mode" IN ('flat','percent_of_night')),
  ADD CONSTRAINT "properties_fee_value_ck" CHECK ("early_check_in_fee_value" >= 0 AND "late_check_out_fee_value" >= 0
    AND ("early_check_in_fee_mode" = 'flat' OR "early_check_in_fee_value" <= 10000)
    AND ("late_check_out_fee_mode" = 'flat' OR "late_check_out_fee_value" <= 10000)),
  ADD CONSTRAINT "properties_tax_bps_ck" CHECK ("vat_bps" BETWEEN 0 AND 10000 AND "service_charge_bps" BETWEEN 0 AND 10000),
  ADD CONSTRAINT "properties_rounding_ck" CHECK ("invoice_rounding_paisa" IN (1, 50, 100, 500, 1000));

-- The ID shown at check-in. The full number is kept for the guest register
-- (police reporting for foreign guests); scans stay in guest_documents (R2).
ALTER TABLE "guests"
  ADD COLUMN "id_kind" "guest_document_kind",
  ADD COLUMN "id_number" text,
  ADD CONSTRAINT "guests_id_number_ck" CHECK ("id_number" IS NULL OR ("id_kind" IS NOT NULL AND "id_number" ~ '^[A-Za-z0-9-]{4,30}$'));

CREATE TYPE "public"."folio_status" AS ENUM('open', 'settled', 'billed_to_company');
CREATE TYPE "public"."folio_line_kind" AS ENUM('room', 'early_check_in', 'late_check_out', 'discount', 'extra', 'adjustment');

CREATE TABLE "folios" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"booking_id" uuid NOT NULL,
	"status" "folio_status" DEFAULT 'open' NOT NULL,
	"bill_to_company" boolean DEFAULT false NOT NULL,
	"company_name" text,
	"company_address" text,
	"company_tax_id" text,
	"closed_at" timestamp with time zone,
	"closed_by" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "folios_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "folios_booking_uq" UNIQUE("tenant_id","booking_id"),
	CONSTRAINT "folios_company_ck" CHECK (NOT "bill_to_company" OR length(trim(coalesce("company_name", ''))) > 0),
	CONSTRAINT "folios_closed_ck" CHECK (("status" = 'open') = ("closed_at" IS NULL))
);

CREATE TABLE "folio_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"folio_id" uuid NOT NULL,
	"kind" "folio_line_kind" NOT NULL,
	"description" text NOT NULL,
	"service_date" date,
	"booking_room_id" uuid,
	"amount_paisa" bigint NOT NULL,
	"service_charge_paisa" bigint DEFAULT 0 NOT NULL,
	"vat_paisa" bigint DEFAULT 0 NOT NULL,
	"total_paisa" bigint NOT NULL,
	"reverses_id" uuid,
	"reason" text,
	"posted_by" text NOT NULL,
	"posted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "folio_lines_tenant_id_uq" UNIQUE("tenant_id","id"),
	-- A line can be reversed once.
	CONSTRAINT "folio_lines_reverses_uq" UNIQUE("tenant_id","reverses_id"),
	CONSTRAINT "folio_lines_total_ck" CHECK ("total_paisa" = "amount_paisa" + "service_charge_paisa" + "vat_paisa"),
	CONSTRAINT "folio_lines_description_ck" CHECK (length(trim("description")) > 0)
);

CREATE TABLE "cashbox_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"opened_by" text NOT NULL,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"opening_float_paisa" bigint DEFAULT 0 NOT NULL,
	"closed_at" timestamp with time zone,
	"closed_by" text,
	"closing_count_paisa" bigint,
	CONSTRAINT "cashbox_sessions_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "cashbox_sessions_float_ck" CHECK ("opening_float_paisa" >= 0),
	CONSTRAINT "cashbox_sessions_closed_ck" CHECK (("closed_at" IS NULL) = ("closed_by" IS NULL))
);
-- One open drawer per person per property.
CREATE UNIQUE INDEX "cashbox_sessions_one_open_uq" ON "cashbox_sessions" ("tenant_id","property_id","opened_by") WHERE "closed_at" IS NULL;

CREATE TABLE "document_counters" (
	"tenant_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"last_value" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "document_counters_pk" PRIMARY KEY("tenant_id","property_id","kind"),
	CONSTRAINT "document_counters_kind_ck" CHECK ("kind" IN ('invoice','receipt'))
);

CREATE TABLE "invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"folio_id" uuid NOT NULL,
	"number" text NOT NULL,
	"snapshot" jsonb NOT NULL,
	"total_paisa" bigint NOT NULL,
	"balance_paisa" bigint NOT NULL,
	"issued_by" text NOT NULL,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoices_number_uq" UNIQUE("tenant_id","property_id","number"),
	CONSTRAINT "invoices_folio_uq" UNIQUE("tenant_id","folio_id"),
	CONSTRAINT "invoices_number_ck" CHECK ("number" ~ '^INV-[0-9]{6,}$')
);

-- Payments (0004) become a proper ledger: folio link, refunds as reversals,
-- receipt numbers and the cashbox session a cash payment went into.
ALTER TABLE "payments" ADD CONSTRAINT "payments_tenant_id_uq" UNIQUE("tenant_id","id");
ALTER TABLE "payments"
  ADD COLUMN "folio_id" uuid,
  ADD COLUMN "reverses_id" uuid,
  ADD COLUMN "cashbox_session_id" uuid,
  ADD COLUMN "receipt_no" text,
  ADD COLUMN "reason" text,
  ADD CONSTRAINT "payments_refund_sign_ck" CHECK ("reverses_id" IS NULL OR "amount_paisa" < 0),
  ADD CONSTRAINT "payments_receipt_ck" CHECK ("receipt_no" IS NULL OR "receipt_no" ~ '^RC-[0-9]{6,}$');

ALTER TABLE "folios" ADD CONSTRAINT "folios_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade;
ALTER TABLE "folios" ADD CONSTRAINT "folios_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE cascade;
ALTER TABLE "folios" ADD CONSTRAINT "folios_booking_fk" FOREIGN KEY ("tenant_id","booking_id") REFERENCES "public"."bookings"("tenant_id","id") ON DELETE restrict;
ALTER TABLE "folio_lines" ADD CONSTRAINT "folio_lines_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade;
ALTER TABLE "folio_lines" ADD CONSTRAINT "folio_lines_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE cascade;
ALTER TABLE "folio_lines" ADD CONSTRAINT "folio_lines_folio_fk" FOREIGN KEY ("tenant_id","folio_id") REFERENCES "public"."folios"("tenant_id","id") ON DELETE restrict;
ALTER TABLE "folio_lines" ADD CONSTRAINT "folio_lines_reverses_fk" FOREIGN KEY ("tenant_id","reverses_id") REFERENCES "public"."folio_lines"("tenant_id","id") ON DELETE restrict;
ALTER TABLE "folio_lines" ADD CONSTRAINT "folio_lines_booking_room_fk" FOREIGN KEY ("tenant_id","booking_room_id") REFERENCES "public"."booking_rooms"("tenant_id","id") ON DELETE SET NULL ("booking_room_id");
ALTER TABLE "cashbox_sessions" ADD CONSTRAINT "cashbox_sessions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade;
ALTER TABLE "cashbox_sessions" ADD CONSTRAINT "cashbox_sessions_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE cascade;
ALTER TABLE "document_counters" ADD CONSTRAINT "document_counters_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade;
ALTER TABLE "document_counters" ADD CONSTRAINT "document_counters_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE cascade;
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade;
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE cascade;
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_folio_fk" FOREIGN KEY ("tenant_id","folio_id") REFERENCES "public"."folios"("tenant_id","id") ON DELETE restrict;
ALTER TABLE "payments" ADD CONSTRAINT "payments_folio_fk" FOREIGN KEY ("tenant_id","folio_id") REFERENCES "public"."folios"("tenant_id","id") ON DELETE restrict;
ALTER TABLE "payments" ADD CONSTRAINT "payments_reverses_fk" FOREIGN KEY ("tenant_id","reverses_id") REFERENCES "public"."payments"("tenant_id","id") ON DELETE restrict;
ALTER TABLE "payments" ADD CONSTRAINT "payments_cashbox_session_fk" FOREIGN KEY ("tenant_id","cashbox_session_id") REFERENCES "public"."cashbox_sessions"("tenant_id","id") ON DELETE restrict;

CREATE INDEX "folios_property_status_idx" ON "folios" USING btree ("tenant_id","property_id","status");
CREATE INDEX "folio_lines_folio_idx" ON "folio_lines" USING btree ("tenant_id","folio_id","posted_at");
CREATE INDEX "payments_property_received_idx" ON "payments" USING btree ("tenant_id","property_id","received_at" DESC);
CREATE INDEX "payments_folio_idx" ON "payments" USING btree ("tenant_id","folio_id");
CREATE INDEX "payments_reverses_idx" ON "payments" USING btree ("tenant_id","reverses_id");
CREATE UNIQUE INDEX "payments_receipt_uq" ON "payments" ("tenant_id","property_id","receipt_no") WHERE "receipt_no" IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['folios','folio_lines','cashbox_sessions','document_counters','invoices']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (tenant_id = app.current_tenant_id()) WITH CHECK (tenant_id = app.current_tenant_id())',
      t || '_isolation', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE ON folios, document_counters TO resovia_app;
-- Opening and closing a drawer; the Cashbox module adds its own append-only entries.
GRANT SELECT, INSERT, UPDATE ON cashbox_sessions TO resovia_app;
-- Folio lines and invoices are append-only for the app, like payments.
GRANT SELECT, INSERT ON folio_lines, invoices TO resovia_app;
