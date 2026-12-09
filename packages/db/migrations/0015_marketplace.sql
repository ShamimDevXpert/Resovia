-- 0015 Resovia marketplace and Guest app: properties that list themselves,
-- guest accounts that span properties, marketplace bookings with full or
-- partial online payment, the gateway transactions behind them and the
-- booking commission ledger. Tables mirror src/schema/marketplace.ts; CHECKs,
-- composite foreign keys, RLS, grants and the SECURITY DEFINER lookups the
-- public search and the payment callbacks use are written here.

-- New values are only used by later transactions (PostgreSQL rule for ADD VALUE).
ALTER TYPE "public"."booking_source" ADD VALUE IF NOT EXISTS 'marketplace';
ALTER TYPE "public"."payment_method" ADD VALUE IF NOT EXISTS 'online';

/* ---------- listings ---------- */

-- A property appears on resovia.app/stays and in the Guest app only when its
-- owner lists it AND its website is live (the listing shows the site's photos,
-- room texts and published reviews; its address is the site's subdomain).
CREATE TABLE "marketplace_listings" (
	"tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE cascade,
	"property_id" uuid NOT NULL REFERENCES "properties"("id") ON DELETE cascade,
	"is_listed" boolean DEFAULT false NOT NULL,
	"area" text,
	"deposit_bps" integer DEFAULT 3000 NOT NULL,
	"allow_partial" boolean DEFAULT true NOT NULL,
	"listed_at" timestamp with time zone,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "marketplace_listings_pk" PRIMARY KEY("tenant_id","property_id"),
	CONSTRAINT "marketplace_listings_property_uq" UNIQUE("property_id"),
	CONSTRAINT "marketplace_listings_deposit_ck" CHECK ("deposit_bps" BETWEEN 1000 AND 9000),
	CONSTRAINT "marketplace_listings_area_ck" CHECK ("area" IS NULL OR length("area") <= 80),
	CONSTRAINT "marketplace_listings_listed_ck" CHECK (NOT "is_listed" OR "listed_at" IS NOT NULL)
);

/* ---------- guest accounts ---------- */

-- One per person, across every property. A Better Auth user; a business's own
-- guest record (guests) is created or matched per property when they book.
CREATE TABLE "guest_accounts" (
	"user_id" text PRIMARY KEY NOT NULL REFERENCES "user"("id") ON DELETE cascade,
	"full_name" text NOT NULL,
	"phone" text,
	"email" text,
	"locale" text DEFAULT 'en' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "guest_accounts_name_ck" CHECK (length(trim("full_name")) BETWEEN 2 AND 120),
	CONSTRAINT "guest_accounts_locale_ck" CHECK ("locale" IN ('en','bn'))
);

/* ---------- marketplace bookings ---------- */

-- The marketplace side of a booking: who booked it, what they chose to pay now
-- and whether the payment arrived before the hold ran out. property_confirmed:
-- the property confirmed it by hand without the online payment (e.g. paid in cash).
CREATE TABLE "marketplace_bookings" (
	"tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE cascade,
	"property_id" uuid NOT NULL REFERENCES "properties"("id") ON DELETE cascade,
	"booking_id" uuid NOT NULL,
	"account_user_id" text REFERENCES "user"("id") ON DELETE SET NULL,
	"payment_choice" text NOT NULL,
	"deposit_bps" integer NOT NULL,
	"stay_total_paisa" bigint NOT NULL,
	"due_now_paisa" bigint NOT NULL,
	"payment_state" text DEFAULT 'awaiting_payment' NOT NULL,
	"hold_expires_at" timestamp with time zone NOT NULL,
	"paid_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "marketplace_bookings_pk" PRIMARY KEY("tenant_id","booking_id"),
	CONSTRAINT "marketplace_bookings_choice_ck" CHECK ("payment_choice" IN ('full','partial')),
	CONSTRAINT "marketplace_bookings_state_ck" CHECK ("payment_state" IN ('awaiting_payment','paid','expired','cancelled','property_confirmed')),
	CONSTRAINT "marketplace_bookings_money_ck" CHECK ("stay_total_paisa" > 0 AND "due_now_paisa" > 0 AND "due_now_paisa" <= "stay_total_paisa"),
	CONSTRAINT "marketplace_bookings_paid_ck" CHECK (("payment_state" = 'paid') = ("paid_at" IS NOT NULL))
);
ALTER TABLE "marketplace_bookings" ADD CONSTRAINT "marketplace_bookings_booking_fk" FOREIGN KEY ("tenant_id","booking_id") REFERENCES "bookings"("tenant_id","id") ON DELETE cascade;
CREATE INDEX "marketplace_bookings_account_idx" ON "marketplace_bookings" ("account_user_id", "created_at" DESC);
CREATE INDEX "marketplace_bookings_hold_idx" ON "marketplace_bookings" ("hold_expires_at") WHERE "payment_state" = 'awaiting_payment';

/* ---------- gateway transactions ---------- */

-- One row per attempt at the payment gateway. Status moves pending → one end
-- state and stays there; the money itself is an append-only row in payments
-- (method 'online'), linked here once the gateway confirms it.
CREATE TABLE "online_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE cascade,
	"property_id" uuid NOT NULL REFERENCES "properties"("id") ON DELETE cascade,
	"booking_id" uuid NOT NULL,
	"tran_id" text NOT NULL,
	"account_user_id" text REFERENCES "user"("id") ON DELETE SET NULL,
	"payment_choice" text NOT NULL,
	"amount_paisa" bigint NOT NULL,
	"method" text DEFAULT 'any' NOT NULL,
	"gateway" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"gateway_ref" text,
	"card_type" text,
	"raw" jsonb,
	"payment_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"settled_at" timestamp with time zone,
	CONSTRAINT "online_payments_tran_uq" UNIQUE("tran_id"),
	CONSTRAINT "online_payments_tran_ck" CHECK ("tran_id" ~ '^[A-Za-z0-9]{10,40}$'),
	CONSTRAINT "online_payments_choice_ck" CHECK ("payment_choice" IN ('full','partial')),
	CONSTRAINT "online_payments_method_ck" CHECK ("method" IN ('any','bkash','nagad','card')),
	CONSTRAINT "online_payments_status_ck" CHECK ("status" IN ('pending','succeeded','failed','cancelled','expired')),
	CONSTRAINT "online_payments_amount_ck" CHECK ("amount_paisa" > 0),
	CONSTRAINT "online_payments_settled_ck" CHECK (("status" = 'pending') = ("settled_at" IS NULL)),
	CONSTRAINT "online_payments_paid_ck" CHECK (("status" = 'succeeded') = ("payment_id" IS NOT NULL))
);
ALTER TABLE "online_payments" ADD CONSTRAINT "online_payments_booking_fk" FOREIGN KEY ("tenant_id","booking_id") REFERENCES "bookings"("tenant_id","id") ON DELETE restrict;
ALTER TABLE "online_payments" ADD CONSTRAINT "online_payments_payment_fk" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE restrict;
CREATE INDEX "online_payments_booking_idx" ON "online_payments" ("tenant_id","booking_id");

/* ---------- commission ledger ---------- */

-- Append-only. An accrual when a marketplace booking is paid (plan rate × room
-- revenue, locked at that moment); a reversal if it is later cancelled before
-- the stay. Walk-in, phone, reception, website, agent and OTA bookings carry 0%
-- and get no row.
CREATE TABLE "booking_commissions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE cascade,
	"property_id" uuid NOT NULL REFERENCES "properties"("id") ON DELETE cascade,
	"booking_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"source" "booking_source" NOT NULL,
	"plan_code" "plan_code" NOT NULL,
	"rate_bps" integer NOT NULL,
	"base_paisa" bigint NOT NULL,
	"amount_paisa" bigint NOT NULL,
	"reverses_id" uuid REFERENCES "booking_commissions"("id"),
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "booking_commissions_once_uq" UNIQUE("tenant_id","booking_id","kind"),
	CONSTRAINT "booking_commissions_kind_ck" CHECK ("kind" IN ('accrual','reversal')),
	CONSTRAINT "booking_commissions_rate_ck" CHECK ("rate_bps" BETWEEN 0 AND 10000),
	CONSTRAINT "booking_commissions_sign_ck" CHECK (
		("kind" = 'accrual' AND "amount_paisa" >= 0 AND "base_paisa" >= 0 AND "reverses_id" IS NULL)
		OR ("kind" = 'reversal' AND "amount_paisa" <= 0 AND "base_paisa" <= 0 AND "reverses_id" IS NOT NULL))
);
ALTER TABLE "booking_commissions" ADD CONSTRAINT "booking_commissions_booking_fk" FOREIGN KEY ("tenant_id","booking_id") REFERENCES "bookings"("tenant_id","id") ON DELETE restrict;
CREATE INDEX "booking_commissions_month_idx" ON "booking_commissions" ("tenant_id","created_at");

/* ---------- RLS ---------- */

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['marketplace_listings','marketplace_bookings','online_payments']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (tenant_id = app.current_tenant_id()) WITH CHECK (tenant_id = app.current_tenant_id())',
      t || '_isolation', t);
  END LOOP;
END $$;

ALTER TABLE "booking_commissions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "booking_commissions" FORCE ROW LEVEL SECURITY;
CREATE POLICY booking_commissions_isolation ON booking_commissions
  USING (tenant_id = app.current_tenant_id())
  WITH CHECK (tenant_id = app.current_tenant_id());
-- Platform admins read every business's commission (for billing and payouts).
CREATE POLICY booking_commissions_platform_read ON booking_commissions FOR SELECT
  USING (app.is_platform_admin());

-- A guest account is seen and changed only by its own user.
ALTER TABLE "guest_accounts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "guest_accounts" FORCE ROW LEVEL SECURITY;
CREATE POLICY guest_accounts_self ON guest_accounts
  USING (user_id = app.current_user_id())
  WITH CHECK (user_id = app.current_user_id());

GRANT SELECT, INSERT, UPDATE ON marketplace_listings, guest_accounts TO resovia_app;
GRANT SELECT, INSERT ON marketplace_bookings TO resovia_app;
GRANT UPDATE ("payment_state", "paid_at", "hold_expires_at", "updated_at") ON marketplace_bookings TO resovia_app;
GRANT SELECT, INSERT ON online_payments TO resovia_app;
GRANT UPDATE ("status", "gateway_ref", "card_type", "raw", "payment_id", "settled_at") ON online_payments TO resovia_app;
-- The ledger is never edited or deleted.
GRANT SELECT, INSERT ON booking_commissions TO resovia_app;

/* ---------- lookups before a tenant is known (ids and public facts only) ---------- */

-- Listed properties with a live website at an active business, with the
-- public facts search needs and the published-review summary.
CREATE OR REPLACE FUNCTION app.marketplace_directory()
RETURNS TABLE (
  tenant_id uuid, property_id uuid, slug text, name text, type text,
  city text, area text, rating numeric, review_count integer
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT l.tenant_id, l.property_id, w.subdomain, p.name, p.type::text, p.city, l.area,
    (SELECT round(avg(r.rating)::numeric, 2) FROM guest_reviews r
      WHERE r.tenant_id = l.tenant_id AND r.property_id = l.property_id AND r.is_published),
    (SELECT count(*)::int FROM guest_reviews r
      WHERE r.tenant_id = l.tenant_id AND r.property_id = l.property_id AND r.is_published)
  FROM marketplace_listings l
  JOIN websites w ON w.tenant_id = l.tenant_id AND w.property_id = l.property_id AND w.is_live
  JOIN properties p ON p.id = l.property_id
  JOIN tenants t ON t.id = l.tenant_id AND t.status = 'active'
  WHERE l.is_listed
  ORDER BY l.listed_at
  LIMIT 2000
$$;
REVOKE ALL ON FUNCTION app.marketplace_directory() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.marketplace_directory() TO resovia_app;

-- One listing by its address (the website subdomain).
CREATE OR REPLACE FUNCTION app.marketplace_listing(p_slug text)
RETURNS TABLE (tenant_id uuid, property_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT l.tenant_id, l.property_id
  FROM marketplace_listings l
  JOIN websites w ON w.tenant_id = l.tenant_id AND w.property_id = l.property_id AND w.is_live
  JOIN tenants t ON t.id = l.tenant_id AND t.status = 'active'
  WHERE l.is_listed AND w.subdomain = lower(p_slug)
$$;
REVOKE ALL ON FUNCTION app.marketplace_listing(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.marketplace_listing(text) TO resovia_app;

-- The signed-in guest's own marketplace bookings, across businesses. Reads
-- app.user_id, so a caller can only ever list their own.
CREATE OR REPLACE FUNCTION app.my_marketplace_bookings()
RETURNS TABLE (tenant_id uuid, property_id uuid, booking_id uuid, created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT m.tenant_id, m.property_id, m.booking_id, m.created_at
  FROM marketplace_bookings m
  JOIN tenants t ON t.id = m.tenant_id AND t.status = 'active'
  WHERE app.current_user_id() IS NOT NULL
    AND m.account_user_id = app.current_user_id()
  ORDER BY m.created_at DESC
  LIMIT 200
$$;
REVOKE ALL ON FUNCTION app.my_marketplace_bookings() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.my_marketplace_bookings() TO resovia_app;

-- Payment gateway callbacks carry only the tran_id.
CREATE OR REPLACE FUNCTION app.online_payment_ref(p_tran_id text)
RETURNS TABLE (tenant_id uuid, property_id uuid, booking_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT o.tenant_id, o.property_id, o.booking_id FROM online_payments o WHERE o.tran_id = p_tran_id
$$;
REVOKE ALL ON FUNCTION app.online_payment_ref(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.online_payment_ref(text) TO resovia_app;

-- Businesses with unpaid marketplace holds that have run out.
CREATE OR REPLACE FUNCTION app.marketplace_holds_due(p_now timestamptz)
RETURNS TABLE (tenant_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT DISTINCT m.tenant_id FROM marketplace_bookings m
  WHERE m.payment_state = 'awaiting_payment' AND m.hold_expires_at <= p_now
$$;
REVOKE ALL ON FUNCTION app.marketplace_holds_due(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.marketplace_holds_due(timestamptz) TO resovia_app;
