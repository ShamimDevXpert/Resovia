-- 0012 Operations: inventory (suppliers, stock items, append-only stock moves,
-- purchase orders), expenses (categories, receipts, paid from a cashbox or the
-- bank), other services (price list and sales to the folio or for cash) and
-- meals (meal plans, a booking's plan and its folio charges).
-- Money is integer paisa. Quantities are integer thousandths of a unit
-- (1.5 kg = 1500). Tables mirror src/schema/operations.ts; CHECKs, composite
-- FKs, RLS and grants are hand-written below.

CREATE TYPE "public"."stock_move_kind" AS ENUM('opening', 'purchase', 'issue', 'adjustment');
CREATE TYPE "public"."po_status" AS ENUM('draft', 'ordered', 'partially_received', 'received', 'cancelled');
CREATE TYPE "public"."expense_paid_from" AS ENUM('cashbox', 'bank');
CREATE TYPE "public"."expense_status" AS ENUM('posted', 'void');
CREATE TYPE "public"."service_kind" AS ENUM('laundry', 'transport', 'tour', 'spa', 'other');
CREATE TYPE "public"."service_settle_method" AS ENUM('folio', 'cash');
CREATE TYPE "public"."service_order_status" AS ENUM('posted', 'void');

/* ---------- inventory ---------- */

CREATE TABLE "suppliers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"name" text NOT NULL,
	"contact_name" text,
	"phone" text,
	"email" text,
	"address" text,
	"note" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "suppliers_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "suppliers_name_ck" CHECK (length(trim("name")) BETWEEN 1 AND 100)
);
CREATE UNIQUE INDEX "suppliers_name_uq" ON "suppliers" USING btree ("tenant_id","property_id",lower("name"));

CREATE TABLE "stock_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"name" text NOT NULL,
	"name_bn" text,
	"sku" text,
	"category" text,
	"unit" text NOT NULL,
	"reorder_level_milli" bigint,
	-- Running balance kept in step with stock_moves (same transaction, row lock).
	"on_hand_milli" bigint DEFAULT 0 NOT NULL,
	-- Weighted average cost per whole unit.
	"avg_cost_paisa" bigint DEFAULT 0 NOT NULL,
	"default_supplier_id" uuid,
	"is_active" boolean DEFAULT true NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_items_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "stock_items_name_ck" CHECK (length(trim("name")) BETWEEN 1 AND 100),
	CONSTRAINT "stock_items_unit_ck" CHECK ("unit" IN ('pcs','kg','g','litre','ml','pack','box','bottle','dozen')),
	CONSTRAINT "stock_items_levels_ck" CHECK (
		"on_hand_milli" >= 0 AND "avg_cost_paisa" >= 0
		AND ("reorder_level_milli" IS NULL OR "reorder_level_milli" >= 0))
);
CREATE UNIQUE INDEX "stock_items_name_uq" ON "stock_items" USING btree ("tenant_id","property_id",lower("name"));
CREATE INDEX "stock_items_property_idx" ON "stock_items" USING btree ("tenant_id","property_id","is_active");

CREATE TABLE "purchase_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"code" text NOT NULL,
	"supplier_id" uuid NOT NULL,
	"status" "po_status" DEFAULT 'draft' NOT NULL,
	"order_date" date NOT NULL,
	"expected_date" date,
	"note" text,
	"total_paisa" bigint DEFAULT 0 NOT NULL,
	"received_value_paisa" bigint DEFAULT 0 NOT NULL,
	"paid_paisa" bigint DEFAULT 0 NOT NULL,
	"ordered_at" timestamp with time zone,
	"ordered_by" text,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" text,
	"cancel_reason" text,
	"created_by" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_orders_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "purchase_orders_code_uq" UNIQUE("tenant_id","property_id","code"),
	CONSTRAINT "purchase_orders_code_ck" CHECK ("code" ~ '^PO-[0-9]{4,}$'),
	CONSTRAINT "purchase_orders_money_ck" CHECK ("total_paisa" >= 0 AND "received_value_paisa" >= 0 AND "paid_paisa" >= 0),
	CONSTRAINT "purchase_orders_cancel_ck" CHECK (("status" = 'cancelled') = ("cancelled_at" IS NOT NULL)),
	CONSTRAINT "purchase_orders_ordered_ck" CHECK ("status" = 'draft' OR "status" = 'cancelled' OR "ordered_at" IS NOT NULL)
);
CREATE INDEX "purchase_orders_property_idx" ON "purchase_orders" USING btree ("tenant_id","property_id","status","order_date");

CREATE TABLE "purchase_order_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"purchase_order_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"quantity_milli" bigint NOT NULL,
	"unit_cost_paisa" bigint NOT NULL,
	"received_milli" bigint DEFAULT 0 NOT NULL,
	"line_total_paisa" bigint NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_order_lines_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "purchase_order_lines_item_uq" UNIQUE("tenant_id","purchase_order_id","item_id"),
	CONSTRAINT "purchase_order_lines_qty_ck" CHECK (
		"quantity_milli" > 0 AND "received_milli" BETWEEN 0 AND "quantity_milli"
		AND "unit_cost_paisa" >= 0 AND "line_total_paisa" >= 0)
);
CREATE INDEX "purchase_order_lines_po_idx" ON "purchase_order_lines" USING btree ("tenant_id","purchase_order_id","sort");

-- Append-only: the app role may only insert. A mistake is a reversal row
-- (same kind, opposite quantity) that points at the row it cancels.
CREATE TABLE "stock_moves" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"kind" "stock_move_kind" NOT NULL,
	"quantity_milli" bigint NOT NULL,
	"unit_cost_paisa" bigint NOT NULL,
	"value_paisa" bigint NOT NULL,
	"balance_after_milli" bigint NOT NULL,
	"department" text,
	"reason" text,
	"note" text,
	"purchase_order_id" uuid,
	"purchase_order_line_id" uuid,
	"reverses_id" uuid,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_moves_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "stock_moves_reverses_uq" UNIQUE("tenant_id","reverses_id"),
	CONSTRAINT "stock_moves_qty_ck" CHECK ("quantity_milli" <> 0 AND "unit_cost_paisa" >= 0 AND "balance_after_milli" >= 0),
	CONSTRAINT "stock_moves_direction_ck" CHECK (
		"reverses_id" IS NOT NULL
		OR ("kind" IN ('opening','purchase') AND "quantity_milli" > 0)
		OR ("kind" = 'issue' AND "quantity_milli" < 0)
		OR "kind" = 'adjustment'),
	CONSTRAINT "stock_moves_department_ck" CHECK (
		("kind" = 'issue') = ("department" IS NOT NULL)
		AND ("department" IS NULL OR "department" IN ('kitchen','bar','housekeeping','maintenance','front_office','other'))),
	CONSTRAINT "stock_moves_reason_ck" CHECK ("kind" <> 'adjustment' OR "reason" IS NOT NULL),
	CONSTRAINT "stock_moves_po_ck" CHECK (("purchase_order_line_id" IS NULL) OR ("kind" = 'purchase' AND "purchase_order_id" IS NOT NULL))
);
CREATE INDEX "stock_moves_item_idx" ON "stock_moves" USING btree ("tenant_id","item_id","created_at");
CREATE INDEX "stock_moves_property_idx" ON "stock_moves" USING btree ("tenant_id","property_id","created_at");

/* ---------- expenses ---------- */

CREATE TABLE "expense_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"code" text,
	"name" text NOT NULL,
	"name_bn" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "expense_categories_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "expense_categories_code_uq" UNIQUE("tenant_id","property_id","code"),
	CONSTRAINT "expense_categories_name_ck" CHECK (length(trim("name")) BETWEEN 1 AND 60)
);
CREATE UNIQUE INDEX "expense_categories_name_uq" ON "expense_categories" USING btree ("tenant_id","property_id",lower("name"));

CREATE TABLE "expenses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"code" text NOT NULL,
	"expense_date" date NOT NULL,
	"category_id" uuid NOT NULL,
	"supplier_id" uuid,
	"description" text NOT NULL,
	"amount_paisa" bigint NOT NULL,
	"paid_from" "expense_paid_from" NOT NULL,
	"reference" text,
	"cashbox_id" uuid,
	"cashbox_session_id" uuid,
	"cashbox_entry_id" uuid,
	"purchase_order_id" uuid,
	"receipt_key" text,
	"receipt_content_type" text,
	"status" "expense_status" DEFAULT 'posted' NOT NULL,
	"void_reason" text,
	"voided_at" timestamp with time zone,
	"voided_by" text,
	"void_entry_id" uuid,
	"created_by" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "expenses_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "expenses_code_uq" UNIQUE("tenant_id","property_id","code"),
	CONSTRAINT "expenses_code_ck" CHECK ("code" ~ '^EX-[0-9]{4,}$'),
	CONSTRAINT "expenses_amount_ck" CHECK ("amount_paisa" > 0),
	CONSTRAINT "expenses_description_ck" CHECK (length(trim("description")) BETWEEN 1 AND 200),
	CONSTRAINT "expenses_cash_ck" CHECK (
		("paid_from" = 'cashbox') = ("cashbox_entry_id" IS NOT NULL)
		AND ("paid_from" = 'cashbox') = ("cashbox_session_id" IS NOT NULL)),
	CONSTRAINT "expenses_receipt_ck" CHECK (("receipt_key" IS NULL) = ("receipt_content_type" IS NULL)),
	CONSTRAINT "expenses_void_ck" CHECK (
		("status" = 'void') = ("voided_at" IS NOT NULL)
		AND ("status" <> 'void' OR length(trim(coalesce("void_reason", ''))) > 0))
);
CREATE INDEX "expenses_property_date_idx" ON "expenses" USING btree ("tenant_id","property_id","expense_date");
CREATE INDEX "expenses_po_idx" ON "expenses" USING btree ("tenant_id","purchase_order_id") WHERE "purchase_order_id" IS NOT NULL;

/* ---------- other services ---------- */

CREATE TABLE "service_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"kind" "service_kind" NOT NULL,
	"name" text NOT NULL,
	"name_bn" text,
	"unit" text DEFAULT 'item' NOT NULL,
	"price_paisa" bigint NOT NULL,
	"service_charge" boolean DEFAULT true NOT NULL,
	"vat" boolean DEFAULT true NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "service_items_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "service_items_name_ck" CHECK (length(trim("name")) BETWEEN 1 AND 80),
	CONSTRAINT "service_items_unit_ck" CHECK ("unit" IN ('item','trip','person','hour','session','km')),
	CONSTRAINT "service_items_price_ck" CHECK ("price_paisa" >= 0)
);
CREATE INDEX "service_items_property_idx" ON "service_items" USING btree ("tenant_id","property_id","kind","sort");

CREATE TABLE "service_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"code" text NOT NULL,
	"service_item_id" uuid,
	"kind" "service_kind" NOT NULL,
	"name" text NOT NULL,
	"booking_id" uuid,
	"room_id" uuid,
	"guest_name" text,
	"quantity" integer NOT NULL,
	"unit_price_paisa" bigint NOT NULL,
	"amount_paisa" bigint NOT NULL,
	"service_charge_paisa" bigint NOT NULL,
	"vat_paisa" bigint NOT NULL,
	"total_paisa" bigint NOT NULL,
	"settle_method" "service_settle_method" NOT NULL,
	"folio_line_id" uuid,
	"cashbox_session_id" uuid,
	"cashbox_entry_id" uuid,
	"service_date" date NOT NULL,
	"note" text,
	"status" "service_order_status" DEFAULT 'posted' NOT NULL,
	"void_reason" text,
	"voided_at" timestamp with time zone,
	"voided_by" text,
	"void_folio_line_id" uuid,
	"void_entry_id" uuid,
	"created_by" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "service_orders_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "service_orders_code_uq" UNIQUE("tenant_id","property_id","code"),
	CONSTRAINT "service_orders_code_ck" CHECK ("code" ~ '^SV-[0-9]{4,}$'),
	CONSTRAINT "service_orders_qty_ck" CHECK ("quantity" BETWEEN 1 AND 999),
	CONSTRAINT "service_orders_money_ck" CHECK (
		"unit_price_paisa" >= 0 AND "amount_paisa" = "unit_price_paisa" * "quantity"
		AND "service_charge_paisa" >= 0 AND "vat_paisa" >= 0
		AND "total_paisa" = "amount_paisa" + "service_charge_paisa" + "vat_paisa"),
	-- To the folio: a stay and its folio line. For cash: a drawer entry.
	CONSTRAINT "service_orders_settle_ck" CHECK (
		("settle_method" = 'folio' AND "booking_id" IS NOT NULL AND "folio_line_id" IS NOT NULL AND "cashbox_entry_id" IS NULL)
		OR ("settle_method" = 'cash' AND "folio_line_id" IS NULL AND "cashbox_entry_id" IS NOT NULL AND "cashbox_session_id" IS NOT NULL)),
	CONSTRAINT "service_orders_void_ck" CHECK (
		("status" = 'void') = ("voided_at" IS NOT NULL)
		AND ("status" <> 'void' OR length(trim(coalesce("void_reason", ''))) > 0))
);
CREATE INDEX "service_orders_property_idx" ON "service_orders" USING btree ("tenant_id","property_id","service_date");
CREATE INDEX "service_orders_booking_idx" ON "service_orders" USING btree ("tenant_id","booking_id") WHERE "booking_id" IS NOT NULL;

/* ---------- meals ---------- */

CREATE TABLE "meal_plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"name_bn" text,
	"breakfast" boolean DEFAULT false NOT NULL,
	"lunch" boolean DEFAULT false NOT NULL,
	"dinner" boolean DEFAULT false NOT NULL,
	-- Per person per night. 0 = included in the room rate (nothing is posted).
	"price_adult_paisa" bigint DEFAULT 0 NOT NULL,
	"price_child_paisa" bigint DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "meal_plans_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "meal_plans_code_uq" UNIQUE("tenant_id","property_id","code"),
	CONSTRAINT "meal_plans_code_ck" CHECK ("code" ~ '^[A-Z0-9]{1,6}$'),
	CONSTRAINT "meal_plans_name_ck" CHECK (length(trim("name")) BETWEEN 1 AND 60),
	CONSTRAINT "meal_plans_price_ck" CHECK ("price_adult_paisa" >= 0 AND "price_child_paisa" >= 0)
);

ALTER TABLE "bookings" ADD COLUMN "meal_plan_id" uuid;

-- Append-only record of the folio lines a booking's meal plan posted. The
-- current charge is the last row whose folio line has not been reversed.
CREATE TABLE "booking_meal_charges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"booking_id" uuid NOT NULL,
	"meal_plan_id" uuid NOT NULL,
	"folio_line_id" uuid NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "booking_meal_charges_tenant_id_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "booking_meal_charges_line_uq" UNIQUE("tenant_id","folio_line_id")
);
CREATE INDEX "booking_meal_charges_booking_idx" ON "booking_meal_charges" USING btree ("tenant_id","booking_id","created_at");

/* ---------- document numbers ---------- */

-- PO-0001, EX-0001 and SV-0001 come from the 0005 document counters. Kinds are
-- written only by the app, so the list becomes a shape check that later
-- migrations do not have to keep in step.
ALTER TABLE "document_counters" DROP CONSTRAINT IF EXISTS "document_counters_kind_ck";
ALTER TABLE "document_counters" ADD CONSTRAINT "document_counters_kind_ck" CHECK ("kind" ~ '^[a-z][a-z_]{0,39}$');

/* ---------- foreign keys ---------- */

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['suppliers','stock_items','purchase_orders','purchase_order_lines','stock_moves',
    'expense_categories','expenses','service_items','service_orders','meal_plans','booking_meal_charges']
  LOOP
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade', t, t || '_tenant_id_tenants_id_fk');
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE cascade', t, t || '_property_id_properties_id_fk');
  END LOOP;
END $$;

ALTER TABLE "stock_items" ADD CONSTRAINT "stock_items_supplier_fk" FOREIGN KEY ("tenant_id","default_supplier_id") REFERENCES "public"."suppliers"("tenant_id","id") ON DELETE SET NULL ("default_supplier_id");
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_supplier_fk" FOREIGN KEY ("tenant_id","supplier_id") REFERENCES "public"."suppliers"("tenant_id","id") ON DELETE restrict;
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_po_fk" FOREIGN KEY ("tenant_id","purchase_order_id") REFERENCES "public"."purchase_orders"("tenant_id","id") ON DELETE cascade;
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_item_fk" FOREIGN KEY ("tenant_id","item_id") REFERENCES "public"."stock_items"("tenant_id","id") ON DELETE restrict;
ALTER TABLE "stock_moves" ADD CONSTRAINT "stock_moves_item_fk" FOREIGN KEY ("tenant_id","item_id") REFERENCES "public"."stock_items"("tenant_id","id") ON DELETE restrict;
ALTER TABLE "stock_moves" ADD CONSTRAINT "stock_moves_po_fk" FOREIGN KEY ("tenant_id","purchase_order_id") REFERENCES "public"."purchase_orders"("tenant_id","id") ON DELETE restrict;
ALTER TABLE "stock_moves" ADD CONSTRAINT "stock_moves_po_line_fk" FOREIGN KEY ("tenant_id","purchase_order_line_id") REFERENCES "public"."purchase_order_lines"("tenant_id","id") ON DELETE restrict;
ALTER TABLE "stock_moves" ADD CONSTRAINT "stock_moves_reverses_fk" FOREIGN KEY ("tenant_id","reverses_id") REFERENCES "public"."stock_moves"("tenant_id","id") ON DELETE restrict;
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_category_fk" FOREIGN KEY ("tenant_id","category_id") REFERENCES "public"."expense_categories"("tenant_id","id") ON DELETE restrict;
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_supplier_fk" FOREIGN KEY ("tenant_id","supplier_id") REFERENCES "public"."suppliers"("tenant_id","id") ON DELETE restrict;
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_cashbox_fk" FOREIGN KEY ("tenant_id","cashbox_id") REFERENCES "public"."cashboxes"("tenant_id","id") ON DELETE restrict;
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_cashbox_session_fk" FOREIGN KEY ("tenant_id","cashbox_session_id") REFERENCES "public"."cashbox_sessions"("tenant_id","id") ON DELETE restrict;
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_cashbox_entry_fk" FOREIGN KEY ("tenant_id","cashbox_entry_id") REFERENCES "public"."cashbox_entries"("tenant_id","id") ON DELETE restrict;
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_void_entry_fk" FOREIGN KEY ("tenant_id","void_entry_id") REFERENCES "public"."cashbox_entries"("tenant_id","id") ON DELETE restrict;
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_po_fk" FOREIGN KEY ("tenant_id","purchase_order_id") REFERENCES "public"."purchase_orders"("tenant_id","id") ON DELETE restrict;
ALTER TABLE "service_orders" ADD CONSTRAINT "service_orders_item_fk" FOREIGN KEY ("tenant_id","service_item_id") REFERENCES "public"."service_items"("tenant_id","id") ON DELETE SET NULL ("service_item_id");
ALTER TABLE "service_orders" ADD CONSTRAINT "service_orders_booking_fk" FOREIGN KEY ("tenant_id","booking_id") REFERENCES "public"."bookings"("tenant_id","id") ON DELETE restrict;
ALTER TABLE "service_orders" ADD CONSTRAINT "service_orders_room_fk" FOREIGN KEY ("tenant_id","room_id") REFERENCES "public"."rooms"("tenant_id","id") ON DELETE restrict;
ALTER TABLE "service_orders" ADD CONSTRAINT "service_orders_folio_line_fk" FOREIGN KEY ("tenant_id","folio_line_id") REFERENCES "public"."folio_lines"("tenant_id","id") ON DELETE restrict;
ALTER TABLE "service_orders" ADD CONSTRAINT "service_orders_void_folio_line_fk" FOREIGN KEY ("tenant_id","void_folio_line_id") REFERENCES "public"."folio_lines"("tenant_id","id") ON DELETE restrict;
ALTER TABLE "service_orders" ADD CONSTRAINT "service_orders_cashbox_session_fk" FOREIGN KEY ("tenant_id","cashbox_session_id") REFERENCES "public"."cashbox_sessions"("tenant_id","id") ON DELETE restrict;
ALTER TABLE "service_orders" ADD CONSTRAINT "service_orders_cashbox_entry_fk" FOREIGN KEY ("tenant_id","cashbox_entry_id") REFERENCES "public"."cashbox_entries"("tenant_id","id") ON DELETE restrict;
ALTER TABLE "service_orders" ADD CONSTRAINT "service_orders_void_entry_fk" FOREIGN KEY ("tenant_id","void_entry_id") REFERENCES "public"."cashbox_entries"("tenant_id","id") ON DELETE restrict;
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_meal_plan_fk" FOREIGN KEY ("tenant_id","meal_plan_id") REFERENCES "public"."meal_plans"("tenant_id","id") ON DELETE restrict;
ALTER TABLE "booking_meal_charges" ADD CONSTRAINT "booking_meal_charges_booking_fk" FOREIGN KEY ("tenant_id","booking_id") REFERENCES "public"."bookings"("tenant_id","id") ON DELETE cascade;
ALTER TABLE "booking_meal_charges" ADD CONSTRAINT "booking_meal_charges_plan_fk" FOREIGN KEY ("tenant_id","meal_plan_id") REFERENCES "public"."meal_plans"("tenant_id","id") ON DELETE restrict;
ALTER TABLE "booking_meal_charges" ADD CONSTRAINT "booking_meal_charges_line_fk" FOREIGN KEY ("tenant_id","folio_line_id") REFERENCES "public"."folio_lines"("tenant_id","id") ON DELETE restrict;

/* ---------- RLS and grants ---------- */

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['suppliers','stock_items','purchase_orders','purchase_order_lines','stock_moves',
    'expense_categories','expenses','service_items','service_orders','meal_plans','booking_meal_charges']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (tenant_id = app.current_tenant_id()) WITH CHECK (tenant_id = app.current_tenant_id())',
      t || '_isolation', t);
  END LOOP;
END $$;

-- Lists are archived (is_active), never deleted, so history keeps its links.
GRANT SELECT, INSERT, UPDATE ON suppliers, stock_items, expense_categories, service_items, meal_plans TO resovia_app;
GRANT SELECT, INSERT, UPDATE ON purchase_orders TO resovia_app;
-- Draft lines are edited by replacing them.
GRANT SELECT, INSERT, UPDATE, DELETE ON purchase_order_lines TO resovia_app;
-- Ledgers: insert only.
GRANT SELECT, INSERT ON stock_moves, booking_meal_charges TO resovia_app;
-- Expenses and service sales are voided (status), never deleted.
GRANT SELECT, INSERT, UPDATE ON expenses, service_orders TO resovia_app;
