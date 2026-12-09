-- 0013 Communication Center, Guests & Chat, Website Management.
-- Tables follow src/schema/communication.ts, plus CHECKs, composite foreign
-- keys, RLS, grants and the SECURITY DEFINER lookups the public pages (website,
-- guest stay page, review form) and the message scheduler use before a tenant
-- is known. Each lookup returns ids only; everything after runs under RLS.

CREATE TABLE "communication_settings" (
	"tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE cascade,
	"property_id" uuid NOT NULL REFERENCES "properties"("id") ON DELETE cascade,
	"default_locale" text DEFAULT 'en' NOT NULL,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "communication_settings_pk" PRIMARY KEY("tenant_id","property_id"),
	CONSTRAINT "communication_settings_locale_ck" CHECK ("default_locale" IN ('en','bn'))
);

CREATE TABLE "message_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE cascade,
	"property_id" uuid NOT NULL REFERENCES "properties"("id") ON DELETE cascade,
	"event" text NOT NULL,
	"channel" text NOT NULL,
	"locale" text NOT NULL,
	"subject" text,
	"body" text NOT NULL,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "message_templates_key_uq" UNIQUE("tenant_id","property_id","event","channel","locale"),
	CONSTRAINT "message_templates_event_ck" CHECK ("event" IN ('booking_confirmed','pre_arrival','check_out_thank_you','review_request')),
	CONSTRAINT "message_templates_channel_ck" CHECK ("channel" IN ('sms','whatsapp','email')),
	CONSTRAINT "message_templates_locale_ck" CHECK ("locale" IN ('en','bn')),
	CONSTRAINT "message_templates_body_ck" CHECK (length(trim("body")) > 0 AND length("body") <= 2000),
	CONSTRAINT "message_templates_subject_ck" CHECK ("channel" <> 'email' OR length(trim(coalesce("subject",''))) > 0)
);

CREATE TABLE "message_automations" (
	"tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE cascade,
	"property_id" uuid NOT NULL REFERENCES "properties"("id") ON DELETE cascade,
	"event" text NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"channels" text[] NOT NULL,
	"offset_value" integer DEFAULT 0 NOT NULL,
	"send_time" text DEFAULT '10:00' NOT NULL,
	"enabled_at" timestamp with time zone,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "message_automations_pk" PRIMARY KEY("tenant_id","property_id","event"),
	CONSTRAINT "message_automations_event_ck" CHECK ("event" IN ('booking_confirmed','pre_arrival','check_out_thank_you','review_request')),
	CONSTRAINT "message_automations_channels_ck" CHECK ("channels" <@ ARRAY['sms','whatsapp','email']::text[]),
	CONSTRAINT "message_automations_offset_ck" CHECK ("offset_value" BETWEEN 0 AND 168),
	CONSTRAINT "message_automations_time_ck" CHECK ("send_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
	CONSTRAINT "message_automations_enabled_ck" CHECK (NOT "enabled" OR "enabled_at" IS NOT NULL)
);

CREATE TABLE "message_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE cascade,
	"property_id" uuid NOT NULL REFERENCES "properties"("id") ON DELETE cascade,
	"booking_id" uuid,
	"guest_id" uuid,
	"kind" text NOT NULL,
	"channel" text NOT NULL,
	"locale" text NOT NULL,
	"to_address" text,
	"subject" text,
	"body" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"provider" text,
	"provider_message_id" text,
	"error" text,
	"dedupe_key" text,
	"due_at" timestamp with time zone DEFAULT now() NOT NULL,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"sent_at" timestamp with time zone,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "message_deliveries_dedupe_uq" UNIQUE("tenant_id","dedupe_key"),
	CONSTRAINT "message_deliveries_kind_ck" CHECK ("kind" IN ('booking_confirmed','pre_arrival','check_out_thank_you','review_request','manual')),
	CONSTRAINT "message_deliveries_channel_ck" CHECK ("channel" IN ('sms','whatsapp','email')),
	CONSTRAINT "message_deliveries_locale_ck" CHECK ("locale" IN ('en','bn')),
	CONSTRAINT "message_deliveries_status_ck" CHECK ("status" IN ('queued','sent','failed','skipped')),
	CONSTRAINT "message_deliveries_sent_ck" CHECK (("status" = 'sent') = ("sent_at" IS NOT NULL)),
	CONSTRAINT "message_deliveries_to_ck" CHECK ("status" = 'skipped' OR "to_address" IS NOT NULL)
);
ALTER TABLE "message_deliveries" ADD CONSTRAINT "message_deliveries_booking_fk" FOREIGN KEY ("tenant_id","booking_id") REFERENCES "bookings"("tenant_id","id") ON DELETE SET NULL ("booking_id");
ALTER TABLE "message_deliveries" ADD CONSTRAINT "message_deliveries_guest_fk" FOREIGN KEY ("tenant_id","guest_id") REFERENCES "guests"("tenant_id","id") ON DELETE SET NULL ("guest_id");
CREATE INDEX "message_deliveries_log_idx" ON "message_deliveries" ("tenant_id","property_id","created_at");
CREATE INDEX "message_deliveries_booking_idx" ON "message_deliveries" ("tenant_id","booking_id");
CREATE INDEX "message_deliveries_guest_idx" ON "message_deliveries" ("tenant_id","guest_id");
CREATE INDEX "message_deliveries_due_idx" ON "message_deliveries" ("due_at") WHERE "status" = 'queued';

CREATE TABLE "guest_portal_links" (
	"tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE cascade,
	"property_id" uuid NOT NULL REFERENCES "properties"("id") ON DELETE cascade,
	"booking_id" uuid NOT NULL,
	"token" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "guest_portal_links_pk" PRIMARY KEY("tenant_id","booking_id"),
	CONSTRAINT "guest_portal_links_token_unique" UNIQUE("token"),
	CONSTRAINT "guest_portal_links_token_ck" CHECK ("token" ~ '^[A-Za-z0-9_-]{24}$')
);
ALTER TABLE "guest_portal_links" ADD CONSTRAINT "guest_portal_links_booking_fk" FOREIGN KEY ("tenant_id","booking_id") REFERENCES "bookings"("tenant_id","id") ON DELETE cascade;

CREATE TABLE "chat_messages" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE cascade,
	"property_id" uuid NOT NULL REFERENCES "properties"("id") ON DELETE cascade,
	"booking_id" uuid NOT NULL,
	"sender" text NOT NULL,
	"author_user_id" text,
	"body" text NOT NULL,
	"read_by_staff_at" timestamp with time zone,
	"read_by_guest_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_messages_sender_ck" CHECK ("sender" IN ('guest','staff')),
	CONSTRAINT "chat_messages_author_ck" CHECK (("sender" = 'staff') = ("author_user_id" IS NOT NULL)),
	CONSTRAINT "chat_messages_body_ck" CHECK (length(trim("body")) > 0 AND length("body") <= 2000)
);
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_booking_fk" FOREIGN KEY ("tenant_id","booking_id") REFERENCES "bookings"("tenant_id","id") ON DELETE cascade;
CREATE INDEX "chat_messages_booking_idx" ON "chat_messages" ("tenant_id","booking_id","id");
CREATE INDEX "chat_messages_inbox_idx" ON "chat_messages" ("tenant_id","property_id","created_at");

CREATE TABLE "guest_reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE cascade,
	"property_id" uuid NOT NULL REFERENCES "properties"("id") ON DELETE cascade,
	"booking_id" uuid NOT NULL,
	"guest_id" uuid NOT NULL,
	"token" text NOT NULL,
	"rating" smallint,
	"comment" text,
	"submitted_at" timestamp with time zone,
	"reply" text,
	"replied_at" timestamp with time zone,
	"replied_by" text,
	"is_published" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "guest_reviews_token_unique" UNIQUE("token"),
	CONSTRAINT "guest_reviews_booking_uq" UNIQUE("tenant_id","booking_id"),
	CONSTRAINT "guest_reviews_token_ck" CHECK ("token" ~ '^[A-Za-z0-9_-]{24}$'),
	CONSTRAINT "guest_reviews_rating_ck" CHECK ("rating" IS NULL OR "rating" BETWEEN 1 AND 5),
	CONSTRAINT "guest_reviews_submitted_ck" CHECK (("rating" IS NULL) = ("submitted_at" IS NULL)),
	CONSTRAINT "guest_reviews_comment_ck" CHECK ("comment" IS NULL OR length("comment") <= 2000),
	CONSTRAINT "guest_reviews_reply_ck" CHECK (("reply" IS NULL) = ("replied_at" IS NULL)),
	CONSTRAINT "guest_reviews_publish_ck" CHECK (NOT "is_published" OR "submitted_at" IS NOT NULL)
);
ALTER TABLE "guest_reviews" ADD CONSTRAINT "guest_reviews_booking_fk" FOREIGN KEY ("tenant_id","booking_id") REFERENCES "bookings"("tenant_id","id") ON DELETE cascade;
ALTER TABLE "guest_reviews" ADD CONSTRAINT "guest_reviews_guest_fk" FOREIGN KEY ("tenant_id","guest_id") REFERENCES "guests"("tenant_id","id") ON DELETE cascade;
CREATE INDEX "guest_reviews_property_idx" ON "guest_reviews" ("tenant_id","property_id","submitted_at");

CREATE TABLE "websites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE cascade,
	"property_id" uuid NOT NULL REFERENCES "properties"("id") ON DELETE cascade,
	"subdomain" text NOT NULL,
	"custom_domain" text,
	"domain_token" text NOT NULL,
	"domain_verified_at" timestamp with time zone,
	"domain_checked_at" timestamp with time zone,
	"draft" jsonb NOT NULL,
	"published" jsonb,
	"published_at" timestamp with time zone,
	"is_live" boolean DEFAULT false NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "websites_subdomain_unique" UNIQUE("subdomain"),
	CONSTRAINT "websites_custom_domain_unique" UNIQUE("custom_domain"),
	CONSTRAINT "websites_property_uq" UNIQUE("tenant_id","property_id"),
	CONSTRAINT "websites_subdomain_ck" CHECK ("subdomain" ~ '^[a-z0-9]([a-z0-9-]{1,38})[a-z0-9]$' AND "subdomain" NOT LIKE '%--%'),
	CONSTRAINT "websites_domain_ck" CHECK ("custom_domain" IS NULL OR "custom_domain" ~ '^[a-z0-9.-]+\.[a-z]{2,}$'),
	CONSTRAINT "websites_verified_ck" CHECK ("domain_verified_at" IS NULL OR "custom_domain" IS NOT NULL),
	CONSTRAINT "websites_live_ck" CHECK (NOT "is_live" OR "published" IS NOT NULL)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['communication_settings','message_templates','message_automations','message_deliveries','guest_portal_links','chat_messages','guest_reviews','websites']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (tenant_id = app.current_tenant_id()) WITH CHECK (tenant_id = app.current_tenant_id())',
      t || '_isolation', t);
  END LOOP;
END $$;

-- Saved templates are reset to the built-in text by deleting the row.
GRANT SELECT, INSERT, UPDATE, DELETE ON message_templates TO resovia_app;
GRANT SELECT, INSERT, UPDATE ON communication_settings, message_automations, guest_reviews, websites TO resovia_app;
-- The delivery log is kept: status moves queued → sent / failed / skipped, rows are never deleted.
GRANT SELECT, INSERT, UPDATE ON message_deliveries TO resovia_app;
GRANT SELECT, INSERT ON guest_portal_links TO resovia_app;
-- Chat lines are never edited or deleted; only the read marks change.
GRANT SELECT, INSERT ON chat_messages TO resovia_app;
GRANT UPDATE ("read_by_staff_at","read_by_guest_at") ON chat_messages TO resovia_app;
GRANT USAGE, SELECT ON SEQUENCE chat_messages_id_seq TO resovia_app;

-- The public website: a host names a live site by its subdomain or its
-- verified custom domain. Only live sites of active businesses are found.
CREATE OR REPLACE FUNCTION app.find_website(p_kind text, p_value text)
RETURNS TABLE (tenant_id uuid, property_id uuid, website_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT w.tenant_id, w.property_id, w.id
  FROM websites w
  JOIN tenants t ON t.id = w.tenant_id AND t.status = 'active'
  WHERE w.is_live
    AND ((p_kind = 'subdomain' AND w.subdomain = lower(p_value))
      OR (p_kind = 'custom' AND w.custom_domain = lower(p_value) AND w.domain_verified_at IS NOT NULL))
$$;
REVOKE ALL ON FUNCTION app.find_website(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.find_website(text, text) TO resovia_app;

-- Whether another property already uses a subdomain or custom domain (the
-- editor checks before saving; the unique constraints are the real guard).
CREATE OR REPLACE FUNCTION app.website_address_taken(p_kind text, p_value text, p_website_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM websites w
    WHERE w.id IS DISTINCT FROM p_website_id
      AND ((p_kind = 'subdomain' AND w.subdomain = lower(p_value))
        OR (p_kind = 'custom' AND w.custom_domain = lower(p_value)))
  )
$$;
REVOKE ALL ON FUNCTION app.website_address_taken(text, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.website_address_taken(text, text, uuid) TO resovia_app;

-- A guest's stay page and chat.
CREATE OR REPLACE FUNCTION app.find_guest_portal(p_token text)
RETURNS TABLE (tenant_id uuid, property_id uuid, booking_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT l.tenant_id, l.property_id, l.booking_id
  FROM guest_portal_links l
  JOIN tenants t ON t.id = l.tenant_id AND t.status = 'active'
  WHERE l.token = p_token
$$;
REVOKE ALL ON FUNCTION app.find_guest_portal(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.find_guest_portal(text) TO resovia_app;

-- A guest's review form.
CREATE OR REPLACE FUNCTION app.find_review(p_token text)
RETURNS TABLE (tenant_id uuid, property_id uuid, review_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT r.tenant_id, r.property_id, r.id
  FROM guest_reviews r
  JOIN tenants t ON t.id = r.tenant_id AND t.status = 'active'
  WHERE r.token = p_token
$$;
REVOKE ALL ON FUNCTION app.find_review(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.find_review(text) TO resovia_app;

-- The message scheduler: businesses with an automation switched on, or a
-- queued message that is due. Ids only.
CREATE OR REPLACE FUNCTION app.messages_due(p_now timestamptz)
RETURNS TABLE (tenant_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT DISTINCT x.tenant_id FROM (
    SELECT a.tenant_id FROM message_automations a WHERE a.enabled
    UNION
    SELECT d.tenant_id FROM message_deliveries d WHERE d.status = 'queued' AND d.due_at <= p_now
  ) x
  JOIN tenants t ON t.id = x.tenant_id AND t.status = 'active'
$$;
REVOKE ALL ON FUNCTION app.messages_due(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.messages_due(timestamptz) TO resovia_app;
