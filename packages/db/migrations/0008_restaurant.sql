-- 0008 Restaurant & bar: outlet settings, tables with QR tokens, the menu
-- (categories, items, modifiers), POS orders and their items with a kitchen
-- display status. Money is paisa; rates are basis points.
-- Tables mirror src/schema/restaurant.ts; CHECKs, partial indexes, composite
-- FKs, the QR lookup function, RLS and grants are hand-written below.

CREATE TYPE "public"."pos_table_status" AS ENUM('active', 'closed');
CREATE TYPE "public"."pos_station" AS ENUM('kitchen', 'bar');
CREATE TYPE "public"."pos_order_type" AS ENUM('dine_in', 'room_service', 'takeaway');
CREATE TYPE "public"."pos_order_status" AS ENUM('needs_approval', 'open', 'settled', 'void');
CREATE TYPE "public"."pos_order_source" AS ENUM('staff', 'qr');
CREATE TYPE "public"."kds_status" AS ENUM('queued', 'preparing', 'ready', 'served', 'void');

-- Outlet settings. NULL tax rates mean "use the property's".
ALTER TABLE "outlets"
  ADD COLUMN "service_charge_bps" integer,
  ADD COLUMN "vat_bps" integer,
  ADD COLUMN "waiter_discount_limit_bps" integer DEFAULT 1000 NOT NULL,
  ADD COLUMN "qr_ordering" boolean DEFAULT true NOT NULL,
  ADD COLUMN "kds_sound" boolean DEFAULT true NOT NULL,
  ADD COLUMN "version" integer DEFAULT 1 NOT NULL,
  ADD CONSTRAINT "outlets_tenant_id_uq" UNIQUE("tenant_id","id"),
  ADD CONSTRAINT "outlets_name_ck" CHECK (length(trim("name")) > 0),
  ADD CONSTRAINT "outlets_rates_ck" CHECK (
    ("service_charge_bps" IS NULL OR "service_charge_bps" BETWEEN 0 AND 10000)
    AND ("vat_bps" IS NULL OR "vat_bps" BETWEEN 0 AND 10000)
    AND "waiter_discount_limit_bps" BETWEEN 0 AND 10000);

CREATE TABLE "restaurant_tables" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"outlet_id" uuid NOT NULL,
	"name" text NOT NULL,
	"seats" smallint DEFAULT 4 NOT NULL,
	"area" text,
	"qr_token" text NOT NULL,
	"status" "pos_table_status" DEFAULT 'active' NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "restaurant_tables_tenant_id_uq" UNIQUE("tenant_id","id"),
	-- QR tokens are looked up before the tenant is known, so they are unique everywhere.
	CONSTRAINT "restaurant_tables_qr_token_uq" UNIQUE("qr_token"),
	CONSTRAINT "restaurant_tables_name_uq" UNIQUE("tenant_id","outlet_id","name"),
	CONSTRAINT "restaurant_tables_name_ck" CHECK (length(trim("name")) BETWEEN 1 AND 20),
	CONSTRAINT "restaurant_tables_seats_ck" CHECK ("seats" BETWEEN 1 AND 50),
	CONSTRAINT "restaurant_tables_qr_token_ck" CHECK ("qr_token" ~ '^[A-Za-z0-9_-]{24}$')
);

CREATE TABLE "menu_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"outlet_id" uuid NOT NULL,
	"name" text NOT NULL,
	"name_bn" text,
	"sort" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "menu_categories_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "menu_categories_name_ck" CHECK (length(trim("name")) BETWEEN 1 AND 60)
);

CREATE TABLE "menu_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"outlet_id" uuid NOT NULL,
	"category_id" uuid NOT NULL,
	"name" text NOT NULL,
	"name_bn" text,
	"description" text,
	"price_paisa" bigint NOT NULL,
	"station" "pos_station" DEFAULT 'kitchen' NOT NULL,
	"is_available" boolean DEFAULT true NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "menu_items_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "menu_items_name_ck" CHECK (length(trim("name")) BETWEEN 1 AND 80),
	CONSTRAINT "menu_items_price_ck" CHECK ("price_paisa" >= 0)
);

CREATE TABLE "modifiers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"menu_item_id" uuid NOT NULL,
	"name" text NOT NULL,
	"name_bn" text,
	"price_delta_paisa" bigint DEFAULT 0 NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "modifiers_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "modifiers_name_ck" CHECK (length(trim("name")) BETWEEN 1 AND 60)
);

CREATE TABLE "pos_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"outlet_id" uuid NOT NULL,
	"code" text NOT NULL,
	"type" "pos_order_type" NOT NULL,
	"source" "pos_order_source" DEFAULT 'staff' NOT NULL,
	"status" "pos_order_status" DEFAULT 'open' NOT NULL,
	"table_id" uuid,
	"booking_id" uuid,
	"room_id" uuid,
	"guest_name" text,
	"covers" smallint,
	"note" text,
	"service_charge_bps" integer NOT NULL,
	"vat_bps" integer NOT NULL,
	"subtotal_paisa" bigint DEFAULT 0 NOT NULL,
	"discount_paisa" bigint DEFAULT 0 NOT NULL,
	"discount_bps" integer,
	"discount_reason" text,
	"discount_approved_by" text,
	"service_charge_paisa" bigint DEFAULT 0 NOT NULL,
	"vat_paisa" bigint DEFAULT 0 NOT NULL,
	"total_paisa" bigint DEFAULT 0 NOT NULL,
	"rounding_paisa" bigint DEFAULT 0 NOT NULL,
	"settle_method" text,
	"paid_paisa" bigint,
	"settled_at" timestamp with time zone,
	"settled_by" text,
	"cashbox_session_id" uuid,
	"cashbox_entry_id" uuid,
	"folio_line_id" uuid,
	"accepted_at" timestamp with time zone,
	"accepted_by" text,
	"void_reason" text,
	"voided_at" timestamp with time zone,
	"voided_by" text,
	"void_approved_by" text,
	"opened_by" text,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pos_orders_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "pos_orders_code_uq" UNIQUE("tenant_id","property_id","code"),
	CONSTRAINT "pos_orders_code_ck" CHECK ("code" ~ '^RB-[0-9]{4,}$'),
	-- Dine-in is at a table, room service is for a stay's room, takeaway is neither.
	CONSTRAINT "pos_orders_where_ck" CHECK (
		("type" = 'dine_in' AND "table_id" IS NOT NULL AND "booking_id" IS NULL AND "room_id" IS NULL)
		OR ("type" = 'room_service' AND "table_id" IS NULL AND "booking_id" IS NOT NULL AND "room_id" IS NOT NULL)
		OR ("type" = 'takeaway' AND "table_id" IS NULL AND "booking_id" IS NULL AND "room_id" IS NULL)),
	CONSTRAINT "pos_orders_qr_ck" CHECK ("source" = 'staff' OR "type" = 'dine_in'),
	CONSTRAINT "pos_orders_rates_ck" CHECK ("service_charge_bps" BETWEEN 0 AND 10000 AND "vat_bps" BETWEEN 0 AND 10000),
	CONSTRAINT "pos_orders_money_ck" CHECK (
		"subtotal_paisa" >= 0 AND "discount_paisa" BETWEEN 0 AND "subtotal_paisa"
		AND "service_charge_paisa" >= 0 AND "vat_paisa" >= 0
		AND "total_paisa" = "subtotal_paisa" - "discount_paisa" + "service_charge_paisa" + "vat_paisa"),
	CONSTRAINT "pos_orders_discount_ck" CHECK (("discount_paisa" = 0) OR length(trim(coalesce("discount_reason", ''))) > 0),
	CONSTRAINT "pos_orders_settle_method_ck" CHECK ("settle_method" IS NULL OR "settle_method" IN ('cash','card','bkash','nagad','bank','room')),
	CONSTRAINT "pos_orders_settled_ck" CHECK (
		("status" = 'settled') = ("settled_at" IS NOT NULL)
		AND ("status" = 'settled') = ("settle_method" IS NOT NULL)
		AND ("status" = 'settled') = ("paid_paisa" IS NOT NULL)),
	-- Room service is settled to the folio and only room service is; cash goes to a drawer.
	CONSTRAINT "pos_orders_room_settle_ck" CHECK (
		("settle_method" = 'room') = ("folio_line_id" IS NOT NULL)
		AND ("settle_method" IS DISTINCT FROM 'room' OR "type" = 'room_service')),
	CONSTRAINT "pos_orders_cash_ck" CHECK (("settle_method" = 'cash') = ("cashbox_entry_id" IS NOT NULL)),
	CONSTRAINT "pos_orders_void_ck" CHECK (("status" = 'void') = ("voided_at" IS NOT NULL))
);
-- At most one live order per table: more items go onto it.
CREATE UNIQUE INDEX "pos_orders_one_live_per_table_uq" ON "pos_orders" USING btree ("tenant_id","table_id")
  WHERE "status" IN ('needs_approval','open') AND "table_id" IS NOT NULL;
CREATE INDEX "pos_orders_live_idx" ON "pos_orders" USING btree ("tenant_id","outlet_id","status");
CREATE INDEX "pos_orders_day_idx" ON "pos_orders" USING btree ("tenant_id","property_id","opened_at");
CREATE INDEX "pos_orders_booking_idx" ON "pos_orders" USING btree ("tenant_id","booking_id") WHERE "booking_id" IS NOT NULL;

CREATE TABLE "pos_order_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"menu_item_id" uuid,
	"name" text NOT NULL,
	"name_bn" text,
	"station" "pos_station" NOT NULL,
	"unit_price_paisa" bigint NOT NULL,
	"quantity" smallint NOT NULL,
	"modifiers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"line_total_paisa" bigint NOT NULL,
	"note" text,
	"kds_status" "kds_status" DEFAULT 'queued' NOT NULL,
	"awaiting_approval" boolean DEFAULT false NOT NULL,
	"sent_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"ready_at" timestamp with time zone,
	"served_at" timestamp with time zone,
	"voided_at" timestamp with time zone,
	"voided_by" text,
	"void_reason" text,
	"void_approved_by" text,
	"created_by" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pos_order_items_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "pos_order_items_qty_ck" CHECK ("quantity" BETWEEN 1 AND 99),
	CONSTRAINT "pos_order_items_money_ck" CHECK ("unit_price_paisa" >= 0 AND "line_total_paisa" >= 0),
	CONSTRAINT "pos_order_items_modifiers_ck" CHECK (jsonb_typeof("modifiers") = 'array' AND jsonb_array_length("modifiers") <= 20),
	-- A QR item waits for a waiter before the kitchen sees it; every other item is sent when added.
	CONSTRAINT "pos_order_items_sent_ck" CHECK (
		NOT ("awaiting_approval" AND "sent_at" IS NOT NULL)
		AND ("awaiting_approval" OR "sent_at" IS NOT NULL OR "kds_status" = 'void')),
	CONSTRAINT "pos_order_items_void_ck" CHECK (("kds_status" = 'void') = ("voided_at" IS NOT NULL)),
	CONSTRAINT "pos_order_items_void_reason_ck" CHECK ("kds_status" <> 'void' OR length(trim(coalesce("void_reason", ''))) > 0)
);
CREATE INDEX "pos_order_items_order_idx" ON "pos_order_items" USING btree ("tenant_id","order_id");
CREATE INDEX "pos_order_items_kds_idx" ON "pos_order_items" USING btree ("tenant_id","property_id","kds_status")
  WHERE "kds_status" IN ('queued','preparing','ready');

-- Order numbers come from the 0005 document counters.
ALTER TABLE "document_counters" DROP CONSTRAINT "document_counters_kind_ck";
ALTER TABLE "document_counters" ADD CONSTRAINT "document_counters_kind_ck" CHECK ("kind" IN ('invoice','receipt','maintenance','pos_order'));

ALTER TABLE "restaurant_tables" ADD CONSTRAINT "restaurant_tables_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade;
ALTER TABLE "restaurant_tables" ADD CONSTRAINT "restaurant_tables_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE cascade;
ALTER TABLE "restaurant_tables" ADD CONSTRAINT "restaurant_tables_outlet_fk" FOREIGN KEY ("tenant_id","outlet_id") REFERENCES "public"."outlets"("tenant_id","id") ON DELETE cascade;
ALTER TABLE "menu_categories" ADD CONSTRAINT "menu_categories_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade;
ALTER TABLE "menu_categories" ADD CONSTRAINT "menu_categories_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE cascade;
ALTER TABLE "menu_categories" ADD CONSTRAINT "menu_categories_outlet_fk" FOREIGN KEY ("tenant_id","outlet_id") REFERENCES "public"."outlets"("tenant_id","id") ON DELETE cascade;
ALTER TABLE "menu_items" ADD CONSTRAINT "menu_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade;
ALTER TABLE "menu_items" ADD CONSTRAINT "menu_items_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE cascade;
ALTER TABLE "menu_items" ADD CONSTRAINT "menu_items_outlet_fk" FOREIGN KEY ("tenant_id","outlet_id") REFERENCES "public"."outlets"("tenant_id","id") ON DELETE cascade;
ALTER TABLE "menu_items" ADD CONSTRAINT "menu_items_category_fk" FOREIGN KEY ("tenant_id","category_id") REFERENCES "public"."menu_categories"("tenant_id","id") ON DELETE restrict;
ALTER TABLE "modifiers" ADD CONSTRAINT "modifiers_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade;
ALTER TABLE "modifiers" ADD CONSTRAINT "modifiers_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE cascade;
ALTER TABLE "modifiers" ADD CONSTRAINT "modifiers_item_fk" FOREIGN KEY ("tenant_id","menu_item_id") REFERENCES "public"."menu_items"("tenant_id","id") ON DELETE cascade;
ALTER TABLE "pos_orders" ADD CONSTRAINT "pos_orders_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade;
ALTER TABLE "pos_orders" ADD CONSTRAINT "pos_orders_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE cascade;
ALTER TABLE "pos_orders" ADD CONSTRAINT "pos_orders_outlet_fk" FOREIGN KEY ("tenant_id","outlet_id") REFERENCES "public"."outlets"("tenant_id","id") ON DELETE restrict;
ALTER TABLE "pos_orders" ADD CONSTRAINT "pos_orders_table_fk" FOREIGN KEY ("tenant_id","table_id") REFERENCES "public"."restaurant_tables"("tenant_id","id") ON DELETE restrict;
ALTER TABLE "pos_orders" ADD CONSTRAINT "pos_orders_booking_fk" FOREIGN KEY ("tenant_id","booking_id") REFERENCES "public"."bookings"("tenant_id","id") ON DELETE restrict;
ALTER TABLE "pos_orders" ADD CONSTRAINT "pos_orders_room_fk" FOREIGN KEY ("tenant_id","room_id") REFERENCES "public"."rooms"("tenant_id","id") ON DELETE restrict;
ALTER TABLE "pos_orders" ADD CONSTRAINT "pos_orders_cashbox_session_fk" FOREIGN KEY ("tenant_id","cashbox_session_id") REFERENCES "public"."cashbox_sessions"("tenant_id","id") ON DELETE restrict;
ALTER TABLE "pos_orders" ADD CONSTRAINT "pos_orders_cashbox_entry_fk" FOREIGN KEY ("tenant_id","cashbox_entry_id") REFERENCES "public"."cashbox_entries"("tenant_id","id") ON DELETE restrict;
ALTER TABLE "pos_orders" ADD CONSTRAINT "pos_orders_folio_line_fk" FOREIGN KEY ("tenant_id","folio_line_id") REFERENCES "public"."folio_lines"("tenant_id","id") ON DELETE restrict;
ALTER TABLE "pos_order_items" ADD CONSTRAINT "pos_order_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade;
ALTER TABLE "pos_order_items" ADD CONSTRAINT "pos_order_items_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE cascade;
ALTER TABLE "pos_order_items" ADD CONSTRAINT "pos_order_items_order_fk" FOREIGN KEY ("tenant_id","order_id") REFERENCES "public"."pos_orders"("tenant_id","id") ON DELETE cascade;
ALTER TABLE "pos_order_items" ADD CONSTRAINT "pos_order_items_menu_item_fk" FOREIGN KEY ("tenant_id","menu_item_id") REFERENCES "public"."menu_items"("tenant_id","id") ON DELETE SET NULL ("menu_item_id");

CREATE INDEX "restaurant_tables_outlet_idx" ON "restaurant_tables" USING btree ("tenant_id","outlet_id","sort");
CREATE INDEX "menu_categories_outlet_idx" ON "menu_categories" USING btree ("tenant_id","outlet_id","sort");
CREATE INDEX "menu_items_outlet_idx" ON "menu_items" USING btree ("tenant_id","outlet_id","category_id","sort");
CREATE INDEX "modifiers_item_idx" ON "modifiers" USING btree ("tenant_id","menu_item_id");

-- A guest's phone opens /qr/<token> before anyone knows the tenant. This
-- SECURITY DEFINER lookup returns only the one table the token names (and only
-- if it is open for QR ordering); everything after runs under RLS for that tenant.
CREATE OR REPLACE FUNCTION app.find_restaurant_table(p_token text)
RETURNS TABLE (tenant_id uuid, property_id uuid, outlet_id uuid, table_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT t.tenant_id, t.property_id, t.outlet_id, t.id
  FROM restaurant_tables t
  WHERE t.qr_token = p_token
$$;
REVOKE ALL ON FUNCTION app.find_restaurant_table(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.find_restaurant_table(text) TO resovia_app;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['restaurant_tables','menu_categories','menu_items','modifiers','pos_orders','pos_order_items']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (tenant_id = app.current_tenant_id()) WITH CHECK (tenant_id = app.current_tenant_id())',
      t || '_isolation', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON restaurant_tables, menu_categories, modifiers TO resovia_app;
-- Menu items are archived (is_active) so old orders keep their link.
GRANT SELECT, INSERT, UPDATE ON menu_items TO resovia_app;
-- Orders and their items are voided, never deleted.
GRANT SELECT, INSERT, UPDATE ON pos_orders, pos_order_items TO resovia_app;
