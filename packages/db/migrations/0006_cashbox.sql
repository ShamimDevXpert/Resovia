-- 0006 Cashbox: front desk and restaurant cash drawers, their daily sessions
-- and an append-only ledger of cash movements. Money is paisa.
-- 0005 (check-in, folio and payments) adds payments.cashbox_session_id without
-- a foreign key; this file adds the column if 0005 has not, then the key, so
-- either branch can merge first.

CREATE TYPE "public"."cashbox_kind" AS ENUM('front_desk', 'restaurant');
CREATE TYPE "public"."cashbox_session_status" AS ENUM('open', 'closed');
CREATE TYPE "public"."cash_direction" AS ENUM('in', 'out');

-- Variance a drawer may close with before a manager PIN and note are needed (৳500).
ALTER TABLE "properties" ADD COLUMN "cash_variance_limit_paisa" bigint DEFAULT 50000 NOT NULL;
ALTER TABLE "properties" ADD CONSTRAINT "properties_cash_variance_limit_ck" CHECK ("cash_variance_limit_paisa" >= 0);

CREATE TABLE "cashboxes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"kind" "cashbox_kind" NOT NULL,
	"outlet_id" uuid,
	"name" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cashboxes_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "cashboxes_name_ck" CHECK (length(trim("name")) > 0),
	-- A restaurant drawer belongs to an outlet; the front desk drawer does not.
	CONSTRAINT "cashboxes_outlet_ck" CHECK (("kind" = 'restaurant') = ("outlet_id" IS NOT NULL))
);

CREATE TABLE "cashbox_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"cashbox_id" uuid NOT NULL,
	"business_date" date NOT NULL,
	"status" "cashbox_session_status" DEFAULT 'open' NOT NULL,
	"opening_float_paisa" bigint NOT NULL,
	"opened_by" text NOT NULL,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_by" text,
	"closed_at" timestamp with time zone,
	"expected_paisa" bigint,
	"counted_paisa" bigint,
	"variance_paisa" bigint,
	"denominations" jsonb,
	"close_note" text,
	"approved_by" text,
	CONSTRAINT "cashbox_sessions_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "cashbox_sessions_float_ck" CHECK ("opening_float_paisa" >= 0),
	CONSTRAINT "cashbox_sessions_closed_ck" CHECK (
		("status" = 'open' AND "closed_at" IS NULL AND "closed_by" IS NULL AND "counted_paisa" IS NULL
			AND "expected_paisa" IS NULL AND "variance_paisa" IS NULL)
		OR ("status" = 'closed' AND "closed_at" IS NOT NULL AND "closed_by" IS NOT NULL
			AND "counted_paisa" IS NOT NULL AND "counted_paisa" >= 0 AND "expected_paisa" IS NOT NULL
			AND "variance_paisa" = "counted_paisa" - "expected_paisa" AND "denominations" IS NOT NULL)
	)
);

CREATE TABLE "cashbox_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"cashbox_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"direction" "cash_direction" NOT NULL,
	"category" text NOT NULL,
	"amount_paisa" bigint NOT NULL,
	"note" text,
	"reverses_id" uuid,
	"handover_id" uuid,
	"source_type" text,
	"source_id" uuid,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cashbox_entries_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "cashbox_entries_amount_ck" CHECK ("amount_paisa" > 0),
	CONSTRAINT "cashbox_entries_category_ck" CHECK ("category" IN (
		'room_payment','other_services','restaurant_sales','handover_in','float_top_up','other_in',
		'refund','petty_expense','supplier_payment','staff_advance','owner_withdrawal','bank_deposit','handover_out','other_out')),
	-- An original entry moves cash on its category's side; a reversal moves it back.
	CONSTRAINT "cashbox_entries_side_ck" CHECK (
		("direction" = 'in') = (("category" IN ('room_payment','other_services','restaurant_sales','handover_in','float_top_up','other_in')) = ("reverses_id" IS NULL))
	),
	CONSTRAINT "cashbox_entries_handover_ck" CHECK (("category" IN ('handover_in','handover_out')) = ("handover_id" IS NOT NULL)),
	CONSTRAINT "cashbox_entries_source_ck" CHECK (("source_type" IS NULL) = ("source_id" IS NULL)),
	-- An entry is reversed at most once.
	CONSTRAINT "cashbox_entries_reverses_uq" UNIQUE("tenant_id","reverses_id")
);

-- Hashed approval PINs (scrypt) for managers who sign off cash variances.
CREATE TABLE "approval_pins" (
	"tenant_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"pin_hash" text NOT NULL,
	"failed_attempts" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "approval_pins_pk" PRIMARY KEY("tenant_id","user_id")
);

ALTER TABLE "cashboxes" ADD CONSTRAINT "cashboxes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade;
ALTER TABLE "cashboxes" ADD CONSTRAINT "cashboxes_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE cascade;
ALTER TABLE "cashboxes" ADD CONSTRAINT "cashboxes_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE restrict;
ALTER TABLE "cashbox_sessions" ADD CONSTRAINT "cashbox_sessions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade;
ALTER TABLE "cashbox_sessions" ADD CONSTRAINT "cashbox_sessions_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE cascade;
ALTER TABLE "cashbox_sessions" ADD CONSTRAINT "cashbox_sessions_cashbox_fk" FOREIGN KEY ("tenant_id","cashbox_id") REFERENCES "public"."cashboxes"("tenant_id","id") ON DELETE restrict;
ALTER TABLE "cashbox_entries" ADD CONSTRAINT "cashbox_entries_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade;
ALTER TABLE "cashbox_entries" ADD CONSTRAINT "cashbox_entries_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE cascade;
ALTER TABLE "cashbox_entries" ADD CONSTRAINT "cashbox_entries_cashbox_fk" FOREIGN KEY ("tenant_id","cashbox_id") REFERENCES "public"."cashboxes"("tenant_id","id") ON DELETE restrict;
ALTER TABLE "cashbox_entries" ADD CONSTRAINT "cashbox_entries_session_fk" FOREIGN KEY ("tenant_id","session_id") REFERENCES "public"."cashbox_sessions"("tenant_id","id") ON DELETE restrict;
ALTER TABLE "cashbox_entries" ADD CONSTRAINT "cashbox_entries_reverses_fk" FOREIGN KEY ("tenant_id","reverses_id") REFERENCES "public"."cashbox_entries"("tenant_id","id") ON DELETE restrict;
ALTER TABLE "approval_pins" ADD CONSTRAINT "approval_pins_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade;
ALTER TABLE "approval_pins" ADD CONSTRAINT "approval_pins_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade;

-- One front desk drawer per property, one drawer per outlet.
CREATE UNIQUE INDEX "cashboxes_front_desk_uq" ON "cashboxes" ("tenant_id","property_id") WHERE "kind" = 'front_desk';
CREATE UNIQUE INDEX "cashboxes_outlet_uq" ON "cashboxes" ("tenant_id","outlet_id") WHERE "outlet_id" IS NOT NULL;
-- A handover has exactly one leg per side (reversals carry the same handover id).
CREATE UNIQUE INDEX "cashbox_entries_handover_uq" ON "cashbox_entries" ("tenant_id","handover_id","direction") WHERE "handover_id" IS NOT NULL AND "reverses_id" IS NULL;
-- One open session per cashbox.
CREATE UNIQUE INDEX "cashbox_sessions_one_open_uq" ON "cashbox_sessions" ("tenant_id","cashbox_id") WHERE "status" = 'open';
CREATE INDEX "cashbox_sessions_closed_idx" ON "cashbox_sessions" ("tenant_id","property_id","business_date");
CREATE INDEX "cashbox_entries_session_idx" ON "cashbox_entries" ("tenant_id","session_id","created_at");
CREATE INDEX "cashbox_entries_property_idx" ON "cashbox_entries" ("tenant_id","property_id","created_at");
CREATE INDEX "cashbox_entries_source_idx" ON "cashbox_entries" ("tenant_id","source_type","source_id") WHERE "source_id" IS NOT NULL;

-- Payments taken in cash point at the drawer session they went into.
ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "cashbox_session_id" uuid;
ALTER TABLE "payments" ADD CONSTRAINT "payments_cashbox_session_fk" FOREIGN KEY ("tenant_id","cashbox_session_id") REFERENCES "public"."cashbox_sessions"("tenant_id","id") ON DELETE restrict;

-- Entries only go into an open session, on the session's own cashbox and
-- property. FOR SHARE makes a concurrent close wait for this insert to commit.
CREATE FUNCTION app.cashbox_entry_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s record;
BEGIN
  SELECT status, cashbox_id, property_id INTO s
    FROM cashbox_sessions WHERE tenant_id = NEW.tenant_id AND id = NEW.session_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'cashbox session % not found', NEW.session_id USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF s.status <> 'open' THEN
    RAISE EXCEPTION 'cashbox session is closed' USING ERRCODE = 'check_violation', CONSTRAINT = 'cashbox_entries_session_open';
  END IF;
  IF s.cashbox_id <> NEW.cashbox_id OR s.property_id <> NEW.property_id THEN
    RAISE EXCEPTION 'entry does not match its session' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER cashbox_entries_guard BEFORE INSERT ON cashbox_entries
  FOR EACH ROW EXECUTE FUNCTION app.cashbox_entry_guard();

-- A session's opening is fixed, a closed session is final, and sessions are
-- never deleted by the app (no DELETE grant).
CREATE FUNCTION app.cashbox_session_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'closed' THEN
    RAISE EXCEPTION 'a closed cashbox day cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.tenant_id <> OLD.tenant_id OR NEW.property_id <> OLD.property_id OR NEW.cashbox_id <> OLD.cashbox_id
     OR NEW.business_date <> OLD.business_date OR NEW.opening_float_paisa <> OLD.opening_float_paisa
     OR NEW.opened_by <> OLD.opened_by OR NEW.opened_at <> OLD.opened_at THEN
    RAISE EXCEPTION 'a cashbox opening cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER cashbox_sessions_guard BEFORE UPDATE ON cashbox_sessions
  FOR EACH ROW EXECUTE FUNCTION app.cashbox_session_guard();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['cashboxes','cashbox_sessions','cashbox_entries','approval_pins']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (tenant_id = app.current_tenant_id()) WITH CHECK (tenant_id = app.current_tenant_id())',
      t || '_isolation', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE ON cashboxes, cashbox_sessions TO resovia_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON approval_pins TO resovia_app;
-- The cash ledger is append-only for the app: corrections are reversal entries.
GRANT SELECT, INSERT ON cashbox_entries TO resovia_app;
