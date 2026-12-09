-- 0010 SaaS billing and platform admin.
-- Resovia's own billing of its customers (not the hotel's guest payments):
-- plan prices, the subscription's term and units, invoices, an append-only log
-- of payment events from SSLCommerz (or a manual bank transfer), and for the
-- platform: impersonation sessions and a platform audit log.
-- Money is integer paisa, rates are basis points. Nothing here deletes data:
-- an unpaid business goes read-only, never away.
-- 0009 is taken by the dashboard / night audit / reports phase.

-- ---------------------------------------------------------------- plans
ALTER TABLE "plans"
  ADD COLUMN "unit" text DEFAULT 'room' NOT NULL,
  ADD COLUMN "launch_price_per_room_month_paisa" integer,
  ADD COLUMN "launch_ends_on" date,
  ADD COLUMN "launch_activation_fee_paisa" integer,
  ADD COLUMN "min_units" integer DEFAULT 1 NOT NULL,
  ADD COLUMN "max_units" integer,
  ADD COLUMN "discount_6m_bps" integer DEFAULT 1000 NOT NULL,
  ADD COLUMN "discount_12m_bps" integer DEFAULT 2500 NOT NULL,
  ADD COLUMN "is_quote_only" boolean DEFAULT false NOT NULL,
  ADD COLUMN "is_public" boolean DEFAULT true NOT NULL;

ALTER TABLE "plans"
  ADD CONSTRAINT "plans_unit_ck" CHECK ("unit" IN ('room', 'outlet')),
  ADD CONSTRAINT "plans_prices_ck" CHECK (
    "price_per_room_month_paisa" >= 0 AND "activation_fee_paisa" >= 0
    AND coalesce("launch_price_per_room_month_paisa", 0) >= 0
    AND coalesce("launch_activation_fee_paisa", 0) >= 0
    AND "booking_commission_bps" BETWEEN 0 AND 10000
    AND "discount_6m_bps" BETWEEN 0 AND 10000 AND "discount_12m_bps" BETWEEN 0 AND 10000),
  ADD CONSTRAINT "plans_units_ck" CHECK ("min_units" >= 1 AND ("max_units" IS NULL OR "max_units" >= "min_units"));

-- PLACEHOLDER PRICES (see @resovia/core/billing PLACEHOLDER_PLAN_PRICES).
-- Only filled where a plan still has no price, so real prices set on
-- Admin → Plans are never overwritten by a re-run.
INSERT INTO "plans" ("code", "name", "unit", "price_per_room_month_paisa", "launch_price_per_room_month_paisa",
  "launch_ends_on", "activation_fee_paisa", "launch_activation_fee_paisa", "booking_commission_bps",
  "min_units", "max_units", "is_quote_only", "sort")
VALUES
  ('starter',  'Starter',  'room',    4000,   3000, '2027-06-30',  200000, 100000, 200,  1,   30, false, 0),
  ('business', 'Business', 'room',    9500,   7500, '2027-06-30',  600000, 350000, 150,  5,  200, false, 1),
  ('ultra',    'Ultra',    'room',   16000,  13000, '2027-06-30', 1500000, 900000, 100, 10, NULL, false, 2),
  ('custom',   'Custom',   'room',       0,   NULL, NULL,               0,   NULL,   0,  1, NULL, true,  3),
  ('pos',      'POS',      'outlet', 150000, 120000, '2027-06-30',  300000, 200000,   0,  1,   10, false, 4)
ON CONFLICT ("code") DO UPDATE SET
  "unit" = EXCLUDED."unit",
  "price_per_room_month_paisa" = EXCLUDED."price_per_room_month_paisa",
  "launch_price_per_room_month_paisa" = EXCLUDED."launch_price_per_room_month_paisa",
  "launch_ends_on" = EXCLUDED."launch_ends_on",
  "activation_fee_paisa" = EXCLUDED."activation_fee_paisa",
  "launch_activation_fee_paisa" = EXCLUDED."launch_activation_fee_paisa",
  "booking_commission_bps" = EXCLUDED."booking_commission_bps",
  "min_units" = EXCLUDED."min_units",
  "max_units" = EXCLUDED."max_units",
  "is_quote_only" = EXCLUDED."is_quote_only"
WHERE "plans"."price_per_room_month_paisa" = 0 AND "plans"."activation_fee_paisa" = 0;

-- ---------------------------------------------------------------- subscriptions
ALTER TABLE "subscriptions"
  ADD COLUMN "term_months" smallint DEFAULT 1 NOT NULL,
  ADD COLUMN "billed_units" integer DEFAULT 1 NOT NULL,
  -- Per-unit monthly price locked in when the plan was chosen (keeps a launch price on renewals).
  ADD COLUMN "unit_price_paisa" integer,
  -- What the subscription renews at per term, after the term discount. Feeds MRR.
  ADD COLUMN "recurring_paisa" bigint DEFAULT 0 NOT NULL,
  ADD COLUMN "activation_paid_at" timestamp with time zone,
  -- A downgrade waits for the renewal.
  ADD COLUMN "pending_plan_code" "plan_code" REFERENCES "plans"("code"),
  ADD COLUMN "pending_units" integer,
  ADD COLUMN "pending_term_months" smallint,
  ADD COLUMN "cancelled_at" timestamp with time zone,
  ADD COLUMN "version" integer DEFAULT 1 NOT NULL;

ALTER TABLE "subscriptions"
  ADD CONSTRAINT "subscriptions_term_ck" CHECK ("term_months" IN (1, 6, 12)),
  ADD CONSTRAINT "subscriptions_pending_term_ck" CHECK ("pending_term_months" IS NULL OR "pending_term_months" IN (1, 6, 12)),
  ADD CONSTRAINT "subscriptions_units_ck" CHECK ("billed_units" >= 1 AND ("pending_units" IS NULL OR "pending_units" >= 1)),
  ADD CONSTRAINT "subscriptions_money_ck" CHECK ("recurring_paisa" >= 0 AND coalesce("unit_price_paisa", 0) >= 0),
  ADD CONSTRAINT "subscriptions_tenant_id_uq" UNIQUE ("tenant_id", "id");

-- Existing rows: bill at least the rooms they told onboarding about.
UPDATE "subscriptions" SET "billed_units" = greatest(1, "room_count");

-- ---------------------------------------------------------------- invoices
CREATE TYPE "public"."billing_invoice_kind" AS ENUM ('subscription', 'renewal', 'proration', 'manual');
CREATE TYPE "public"."billing_invoice_status" AS ENUM ('open', 'paid', 'void');

-- Invoice numbers are global (they are Resovia's invoices, not the hotel's).
CREATE SEQUENCE "billing_invoice_seq";

CREATE TABLE "billing_invoices" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE CASCADE,
  "number" text NOT NULL DEFAULT (
    'RSV-' || to_char(now() AT TIME ZONE 'Asia/Dhaka', 'YYMM') || '-' || lpad(nextval('billing_invoice_seq')::text, 5, '0')
  ),
  "kind" "billing_invoice_kind" NOT NULL,
  "status" "billing_invoice_status" DEFAULT 'open' NOT NULL,
  "plan_code" "plan_code" NOT NULL REFERENCES "plans"("code"),
  "term_months" smallint NOT NULL,
  "units" integer NOT NULL,
  "unit_price_paisa" integer NOT NULL,
  "period_start" timestamp with time zone,
  "period_end" timestamp with time zone,
  -- [{ code, label, amountPaisa }]: subscription, term discount, activation, proration credit…
  "lines" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "subtotal_paisa" bigint NOT NULL,
  "vat_bps" integer DEFAULT 0 NOT NULL,
  "vat_paisa" bigint DEFAULT 0 NOT NULL,
  "total_paisa" bigint NOT NULL,
  "includes_activation" boolean DEFAULT false NOT NULL,
  "due_at" timestamp with time zone NOT NULL,
  "issued_at" timestamp with time zone DEFAULT now() NOT NULL,
  "paid_at" timestamp with time zone,
  "voided_at" timestamp with time zone,
  "void_reason" text,
  "created_by" text,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "billing_invoices_number_uq" UNIQUE ("number"),
  CONSTRAINT "billing_invoices_tenant_id_uq" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "billing_invoices_term_ck" CHECK ("term_months" IN (1, 6, 12)),
  CONSTRAINT "billing_invoices_money_ck" CHECK (
    "subtotal_paisa" >= 0 AND "vat_paisa" >= 0 AND "total_paisa" = "subtotal_paisa" + "vat_paisa"),
  CONSTRAINT "billing_invoices_status_ck" CHECK (
    ("status" = 'open' AND "paid_at" IS NULL AND "voided_at" IS NULL)
    OR ("status" = 'paid' AND "paid_at" IS NOT NULL AND "voided_at" IS NULL)
    OR ("status" = 'void' AND "voided_at" IS NOT NULL AND "paid_at" IS NULL AND "void_reason" IS NOT NULL))
);
CREATE INDEX "billing_invoices_tenant_idx" ON "billing_invoices" ("tenant_id", "issued_at" DESC);
CREATE INDEX "billing_invoices_open_idx" ON "billing_invoices" ("tenant_id", "due_at") WHERE "status" = 'open';
-- One renewal invoice per period.
CREATE UNIQUE INDEX "billing_invoices_renewal_uq" ON "billing_invoices" ("tenant_id", "period_start")
  WHERE "kind" = 'renewal' AND "status" <> 'void';

-- ---------------------------------------------------------------- payment events (append-only)
CREATE TYPE "public"."billing_payment_status" AS ENUM ('initiated', 'succeeded', 'failed', 'cancelled');

CREATE TABLE "billing_payments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE CASCADE,
  "invoice_id" uuid NOT NULL,
  -- Our transaction id sent to the gateway; one row per status it reaches.
  "tran_id" text NOT NULL,
  "gateway" text NOT NULL,
  "method" text NOT NULL,
  "status" "billing_payment_status" NOT NULL,
  "amount_paisa" bigint NOT NULL,
  "gateway_ref" text,
  "card_type" text,
  "raw" jsonb,
  "note" text,
  "actor_user_id" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "billing_payments_invoice_fk" FOREIGN KEY ("tenant_id", "invoice_id")
    REFERENCES "billing_invoices" ("tenant_id", "id"),
  CONSTRAINT "billing_payments_tran_status_uq" UNIQUE ("tran_id", "status"),
  CONSTRAINT "billing_payments_amount_ck" CHECK ("amount_paisa" > 0),
  CONSTRAINT "billing_payments_gateway_ck" CHECK ("gateway" IN ('sslcommerz', 'mock', 'manual')),
  CONSTRAINT "billing_payments_method_ck" CHECK ("method" IN ('any', 'bkash', 'nagad', 'card', 'bank', 'other'))
);
CREATE INDEX "billing_payments_invoice_idx" ON "billing_payments" ("tenant_id", "invoice_id", "created_at");

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['billing_invoices', 'billing_payments']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (tenant_id = app.current_tenant_id()) WITH CHECK (tenant_id = app.current_tenant_id())',
      t || '_isolation', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT ON billing_invoices TO resovia_app;
-- Invoices only change status; amounts and lines are fixed once issued.
GRANT UPDATE ("status", "paid_at", "voided_at", "void_reason", "updated_at") ON billing_invoices TO resovia_app;
GRANT SELECT, INSERT ON billing_payments TO resovia_app;
GRANT USAGE, SELECT ON SEQUENCE billing_invoice_seq TO resovia_app;

-- ---------------------------------------------------------------- platform
CREATE OR REPLACE FUNCTION app.is_platform_admin() RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT u.is_platform_admin FROM "user" u WHERE u.id = app.current_user_id()), false)
$$;
REVOKE ALL ON FUNCTION app.is_platform_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.is_platform_admin() TO resovia_app;

-- Every platform-level action: plan changes, price edits, impersonation, manual payments.
CREATE TABLE "platform_audit_logs" (
  "id" bigserial PRIMARY KEY,
  "actor_user_id" text NOT NULL,
  "action" text NOT NULL,
  "tenant_id" uuid REFERENCES "tenants"("id") ON DELETE SET NULL,
  "reason" text,
  "details" jsonb,
  "ip" text,
  "user_agent" text,
  "request_id" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX "platform_audit_logs_created_idx" ON "platform_audit_logs" ("created_at" DESC);
CREATE INDEX "platform_audit_logs_tenant_idx" ON "platform_audit_logs" ("tenant_id", "created_at" DESC);

CREATE TABLE "impersonation_sessions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "admin_user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE CASCADE,
  "reason" text NOT NULL,
  "started_at" timestamp with time zone DEFAULT now() NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "ended_at" timestamp with time zone,
  "ip" text,
  CONSTRAINT "impersonation_reason_ck" CHECK (length(trim("reason")) >= 10)
);
CREATE INDEX "impersonation_sessions_admin_idx" ON "impersonation_sessions" ("admin_user_id", "started_at" DESC);
CREATE INDEX "impersonation_sessions_tenant_idx" ON "impersonation_sessions" ("tenant_id", "started_at" DESC);

-- Platform tables: only platform admins see or write them, and only as themselves.
ALTER TABLE "platform_audit_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "platform_audit_logs" FORCE ROW LEVEL SECURITY;
CREATE POLICY platform_audit_read ON platform_audit_logs FOR SELECT USING (app.is_platform_admin());
CREATE POLICY platform_audit_write ON platform_audit_logs FOR INSERT
  WITH CHECK (app.is_platform_admin() AND actor_user_id = app.current_user_id());

ALTER TABLE "impersonation_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "impersonation_sessions" FORCE ROW LEVEL SECURITY;
CREATE POLICY impersonation_admin ON impersonation_sessions
  USING (app.is_platform_admin())
  WITH CHECK (app.is_platform_admin() AND admin_user_id = app.current_user_id());

GRANT SELECT, INSERT ON platform_audit_logs TO resovia_app;
GRANT USAGE, SELECT ON SEQUENCE platform_audit_logs_id_seq TO resovia_app;
GRANT SELECT, INSERT ON impersonation_sessions TO resovia_app;
GRANT UPDATE ("ended_at") ON impersonation_sessions TO resovia_app;

-- The gateway calls back with only our tran_id; find whose it is.
CREATE OR REPLACE FUNCTION app.billing_payment_tenant(p_tran_id text) RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p.tenant_id FROM billing_payments p WHERE p.tran_id = p_tran_id AND p.status = 'initiated' LIMIT 1
$$;
REVOKE ALL ON FUNCTION app.billing_payment_tenant(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.billing_payment_tenant(text) TO resovia_app;

-- Subscriptions due for a renewal invoice, across tenants (for the daily billing run).
CREATE OR REPLACE FUNCTION app.billing_tenants_due(p_before timestamptz) RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT s.tenant_id FROM subscriptions s
  WHERE s.status = 'active' AND s.current_period_end IS NOT NULL AND s.current_period_end <= p_before
$$;
REVOKE ALL ON FUNCTION app.billing_tenants_due(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.billing_tenants_due(timestamptz) TO resovia_app;

-- Tenants list for platform admins. Refuses everyone else.
CREATE OR REPLACE FUNCTION app.platform_tenants()
RETURNS TABLE (
  tenant_id uuid, name text, slug text, tenant_status text, created_at timestamptz,
  plan_code text, sub_status text, term_months smallint, billed_units integer,
  recurring_paisa bigint, current_period_end timestamptz, trial_ends_at timestamptz,
  pending_plan_code text, custom_features text[],
  oldest_open_due_at timestamptz, open_balance_paisa bigint,
  owner_name text, owner_email text, property_count integer, property_types text[]
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT app.is_platform_admin() THEN
    RAISE EXCEPTION 'platform admin only' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT t.id, t.name, t.slug, t.status::text, t.created_at,
    s.plan_code::text, s.status::text, s.term_months, s.billed_units,
    s.recurring_paisa, s.current_period_end, s.trial_ends_at,
    s.pending_plan_code::text, s.custom_features,
    inv.oldest_due, coalesce(inv.balance, 0)::bigint,
    own.name, own.email,
    coalesce(pr.n, 0)::integer, coalesce(pr.types, '{}'::text[])
  FROM tenants t
  LEFT JOIN subscriptions s ON s.tenant_id = t.id
  LEFT JOIN LATERAL (
    SELECT min(i.due_at) AS oldest_due, sum(i.total_paisa) AS balance
    FROM billing_invoices i WHERE i.tenant_id = t.id AND i.status = 'open'
  ) inv ON true
  LEFT JOIN LATERAL (
    SELECT u.name, u.email FROM memberships m
    JOIN roles r ON r.id = m.role_id AND r.key = 'owner'
    JOIN "user" u ON u.id = m.user_id
    WHERE m.tenant_id = t.id AND m.status = 'active'
    ORDER BY m.created_at LIMIT 1
  ) own ON true
  LEFT JOIN LATERAL (
    SELECT count(*) AS n, array_agg(DISTINCT p.type::text) AS types FROM properties p WHERE p.tenant_id = t.id
  ) pr ON true
  ORDER BY t.created_at DESC;
END $$;
REVOKE ALL ON FUNCTION app.platform_tenants() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.platform_tenants() TO resovia_app;

-- Money actually collected per month (Asia/Dhaka), for the MRR dashboard.
CREATE OR REPLACE FUNCTION app.platform_collected(p_since timestamptz)
RETURNS TABLE (month text, collected_paisa bigint, invoices integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT app.is_platform_admin() THEN
    RAISE EXCEPTION 'platform admin only' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT to_char(i.paid_at AT TIME ZONE 'Asia/Dhaka', 'YYYY-MM'), sum(i.total_paisa)::bigint, count(*)::integer
  FROM billing_invoices i
  WHERE i.status = 'paid' AND i.paid_at >= p_since
  GROUP BY 1 ORDER BY 1;
END $$;
REVOKE ALL ON FUNCTION app.platform_collected(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.platform_collected(timestamptz) TO resovia_app;

-- Price edits from Admin → Plans. Plans stay read-only to the app role otherwise.
CREATE OR REPLACE FUNCTION app.platform_update_plan(
  p_code text, p_price integer, p_launch_price integer, p_launch_ends_on date,
  p_activation integer, p_launch_activation integer, p_commission_bps integer,
  p_min_units integer, p_max_units integer, p_discount_6m_bps integer, p_discount_12m_bps integer,
  p_is_public boolean
) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT app.is_platform_admin() THEN
    RAISE EXCEPTION 'platform admin only' USING ERRCODE = '42501';
  END IF;
  UPDATE plans SET
    price_per_room_month_paisa = p_price,
    launch_price_per_room_month_paisa = p_launch_price,
    launch_ends_on = p_launch_ends_on,
    activation_fee_paisa = p_activation,
    launch_activation_fee_paisa = p_launch_activation,
    booking_commission_bps = p_commission_bps,
    min_units = p_min_units,
    max_units = p_max_units,
    discount_6m_bps = p_discount_6m_bps,
    discount_12m_bps = p_discount_12m_bps,
    is_public = p_is_public,
    updated_at = now()
  WHERE code = p_code::plan_code;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'unknown plan %', p_code USING ERRCODE = 'P0002';
  END IF;
END $$;
REVOKE ALL ON FUNCTION app.platform_update_plan(text, integer, integer, date, integer, integer, integer, integer, integer, integer, integer, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.platform_update_plan(text, integer, integer, date, integer, integer, integer, integer, integer, integer, integer, boolean) TO resovia_app;
