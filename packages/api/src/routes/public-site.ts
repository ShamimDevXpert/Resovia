import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { featuresFor, type Feature, type PlanCode } from "@resovia/core";
import { REVIEW_MAX_COMMENT } from "@resovia/core/messaging";
import { MAX_ONLINE_ROOMS } from "@resovia/core/website";
import {
  chatLinesAfter,
  createOnlineBooking,
  latestChatId,
  loadBillingStatus,
  lookupGuestPortal,
  lookupReview,
  lookupWebsite,
  portalView,
  publicSite,
  reviewForm,
  schema,
  searchStay,
  sendGuestChat,
  submitReview,
  WEBSITE_ACTOR,
  withTenant,
  type PortalRef,
  type SiteRef,
} from "@resovia/db";
import type { Context } from "hono";
import { streamSSE } from "hono/streaming";
import { deliverSoon } from "../jobs/messages";
import { ApiError } from "../lib/errors";
import { appUrl } from "../lib/site-config";
import type { AppEnv } from "../types";
import { jsonBody, ok, run, View } from "./comms-common";
import { errorResponses } from "./schemas";

/**
 * Guest-facing pages with no sign-in: a property's website and booking engine,
 * a guest's stay page with chat, and the review form. Each lookup runs before
 * any tenant is known (SECURITY DEFINER, ids only); the rest runs under RLS.
 */
export const publicSiteRoutes = new OpenAPIHono<AppEnv>();

/* ---------- small guards ---------- */

const hits = new Map<string, number[]>();
/** A simple per-address limit for public writes (per server instance). */
const throttle = (c: Context<AppEnv>, bucket: string, max: number, windowMs: number) => {
  const ip =
    c.req.header("x-forwarded-for")?.split(",")[0]?.trim() || c.req.header("x-real-ip") || "local";
  const key = `${bucket}:${ip}`;
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= max) {
    throw new ApiError(
      429,
      "too_many_requests",
      "Too many attempts. Please try again in a few minutes.",
    );
  }
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5_000) hits.clear();
};

const planState = async (tenantId: string) => {
  const { sub, status } = await withTenant({ tenantId }, (tx) => loadBillingStatus(tx));
  const features = featuresFor({
    planCode: (sub?.planCode ?? "starter") as PlanCode,
    status: sub?.status ?? "trial",
    customFeatures: sub?.customFeatures ?? [],
  });
  return { features, readOnly: Boolean(status?.readOnly) };
};

const siteNotFound = () => new ApiError(404, "not_found", "This website is not available.");

const Kind = z.enum(["subdomain", "custom"]).openapi({ param: { name: "kind", in: "path" } });
const SiteParams = z.object({
  kind: Kind,
  name: z
    .string()
    .min(3)
    .max(253)
    .regex(/^[a-z0-9.-]+$/i)
    .openapi({ param: { name: "name", in: "path" } }),
});

/** The live site for a host, if its plan still includes the website. */
const resolveSite = async (kind: "subdomain" | "custom", name: string, need: Feature[] = []) => {
  const ref = await lookupWebsite(kind, name.toLowerCase());
  if (!ref) throw siteNotFound();
  const state = await planState(ref.tenantId);
  if (!state.features.has("website")) throw siteNotFound();
  if (kind === "custom" && !state.features.has("website_custom_domain")) throw siteNotFound();
  for (const f of need) {
    if (!state.features.has(f)) {
      throw new ApiError(
        423,
        "booking_paused",
        "Online booking is not available right now. Please call us.",
      );
    }
  }
  return { ref, ...state };
};

const inSite = <T>(ref: SiteRef, fn: Parameters<typeof withTenant<T>>[1]) =>
  run(() => withTenant({ tenantId: ref.tenantId, propertyId: ref.propertyId }, fn));

const tag = ["Website (public)"];

/* ---------- website ---------- */

publicSiteRoutes.openapi(
  createRoute({
    method: "get",
    path: "/public/sites/{kind}/{name}",
    tags: tag,
    summary: "A property's published website: content, rooms with from-prices, offers, reviews",
    request: { params: SiteParams },
    responses: { 200: ok(View("PublicSite")), ...errorResponses },
  }),
  async (c) => {
    const { kind, name } = c.req.valid("param");
    const { ref, features, readOnly } = await resolveSite(kind, name);
    const site = await inSite(ref, (tx) => publicSite(tx, ref.propertyId));
    c.header("cache-control", "public, max-age=30, stale-while-revalidate=120");
    return c.json({ ...site, bookingEnabled: features.has("bookings") && !readOnly }, 200);
  },
);

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

publicSiteRoutes.openapi(
  createRoute({
    method: "get",
    path: "/public/sites/{kind}/{name}/availability",
    tags: tag,
    summary:
      "Booking engine search: per room, free or not, nightly prices, closed nights, minimum stay",
    request: {
      params: SiteParams,
      query: z.object({
        checkIn: IsoDate,
        checkOut: IsoDate,
        adults: z.coerce.number().int().min(1).max(20).default(2),
        children: z.coerce.number().int().min(0).max(10).default(0),
      }),
    },
    responses: { 200: ok(View("PublicAvailability")), ...errorResponses },
  }),
  async (c) => {
    const { kind, name } = c.req.valid("param");
    const q = c.req.valid("query");
    const { ref } = await resolveSite(kind, name, ["bookings"]);
    c.header("cache-control", "no-store");
    return c.json(await inSite(ref, (tx) => searchStay(tx, ref.propertyId, q)), 200);
  },
);

publicSiteRoutes.openapi(
  createRoute({
    method: "post",
    path: "/public/sites/{kind}/{name}/bookings",
    tags: tag,
    summary:
      "Book on the website. Confirmed at once, pay at the property; shows in the calendar live.",
    request: {
      params: SiteParams,
      ...jsonBody(
        z
          .object({
            checkIn: IsoDate,
            checkOut: IsoDate,
            rooms: z
              .array(
                z.object({
                  roomTypeId: z.uuid(),
                  adults: z.number().int().min(1).max(20),
                  children: z.number().int().min(0).max(10).default(0),
                }),
              )
              .min(1)
              .max(MAX_ONLINE_ROOMS),
            guest: z.object({
              fullName: z.string().trim().min(2).max(120),
              phone: z.string().trim().min(6).max(30),
              email: z.union([z.email().max(200), z.literal("")]).nullish(),
              language: z.enum(["en", "bn"]).optional(),
            }),
            promoCode: z.string().trim().max(40).nullish(),
            notes: z.string().max(500).nullish(),
            /** Left empty by people; bots fill every field. */
            website: z.string().max(200).optional(),
          })
          .openapi("OnlineBooking"),
      ),
    },
    responses: { 201: ok(View("OnlineBookingCreated"), "Booked"), ...errorResponses },
  }),
  async (c) => {
    const { kind, name } = c.req.valid("param");
    const input = c.req.valid("json");
    if (input.website) throw new ApiError(422, "validation_failed", "Some fields are invalid.");
    throttle(c, "book", 6, 10 * 60_000);
    const { ref, readOnly } = await resolveSite(kind, name, ["bookings"]);
    if (readOnly) {
      throw new ApiError(
        423,
        "booking_paused",
        "Online booking is not available right now. Please call us.",
      );
    }
    const booked = await inSite(ref, async (tx) => {
      const created = await createOnlineBooking(tx, ref, {
        ...input,
        guest: { ...input.guest, email: input.guest.email || null },
      });
      await tx.insert(schema.auditLogs).values({
        tenantId: ref.tenantId,
        propertyId: ref.propertyId,
        actorUserId: WEBSITE_ACTOR,
        action: "booking.created",
        entity: "booking",
        entityId: created.id,
        after: {
          source: "website",
          code: created.code,
          total: created.total,
          host: `${kind}:${name}`,
        },
        ip: c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
        userAgent: c.req.header("user-agent") ?? null,
        requestId: c.get("requestId"),
      });
      return created;
    });
    // Booking confirmation goes out now when the property has it switched on.
    await deliverSoon(ref.tenantId);
    return c.json(
      {
        code: booked.code,
        total: booked.total,
        payAtProperty: true,
        stayUrl: `${appUrl()}/stay/${booked.portalToken}`,
        stayToken: booked.portalToken,
      },
      201,
    );
  },
);

/* ---------- guest stay page and chat ---------- */

const TokenParams = z.object({
  token: z
    .string()
    .regex(/^[A-Za-z0-9_-]{24}$/)
    .openapi({ param: { name: "token", in: "path" } }),
});

const resolvePortal = async (token: string): Promise<PortalRef> => {
  const ref = await lookupGuestPortal(token);
  if (!ref) throw new ApiError(404, "not_found", "This link is not valid.");
  return ref;
};
const inPortal = <T>(ref: PortalRef, fn: Parameters<typeof withTenant<T>>[1]) =>
  run(() => withTenant({ tenantId: ref.tenantId, propertyId: ref.propertyId }, fn));

publicSiteRoutes.openapi(
  createRoute({
    method: "get",
    path: "/public/stay/{token}",
    tags: ["Guest stay page (public)"],
    summary: "A guest's stay: booking summary, hotel contacts and the chat",
    request: { params: TokenParams },
    responses: { 200: ok(View("GuestStay")), ...errorResponses },
  }),
  async (c) => {
    const ref = await resolvePortal(c.req.valid("param").token);
    c.header("cache-control", "no-store");
    const view = await inPortal(ref, (tx) => portalView(tx, ref));
    return c.json(
      { ...view, reviewUrl: view.reviewToken ? `${appUrl()}/review/${view.reviewToken}` : null },
      200,
    );
  },
);

publicSiteRoutes.openapi(
  createRoute({
    method: "post",
    path: "/public/stay/{token}/messages",
    tags: ["Guest stay page (public)"],
    summary: "The guest writes to the hotel; staff see it in Guests & Chat at once",
    request: {
      params: TokenParams,
      ...jsonBody(z.object({ body: z.string().min(1).max(2000) })),
    },
    responses: { 201: ok(View("GuestChatMessage"), "Sent"), ...errorResponses },
  }),
  async (c) => {
    const ref = await resolvePortal(c.req.valid("param").token);
    throttle(c, "chat", 30, 10 * 60_000);
    const { body } = c.req.valid("json");
    return c.json(await inPortal(ref, (tx) => sendGuestChat(tx, ref, body)), 201);
  },
);

/** Live chat for the guest's page: new lines after Last-Event-ID (a chat line id). */
publicSiteRoutes.get("/public/stay/:token/events", async (c) => {
  const token = c.req.param("token");
  if (!/^[A-Za-z0-9_-]{24}$/.test(token))
    throw new ApiError(404, "not_found", "This link is not valid.");
  const ref = await resolvePortal(token);
  const scope = { tenantId: ref.tenantId, propertyId: ref.propertyId };
  const header = c.req.header("last-event-id") ?? c.req.query("after");
  let lastId =
    header && /^\d+$/.test(header)
      ? Number(header)
      : await withTenant(scope, (tx) => latestChatId(tx, ref.bookingId));
  c.header("cache-control", "no-store");
  c.header("x-accel-buffering", "no");
  return streamSSE(c, async (stream) => {
    let open = true;
    stream.onAbort(() => {
      open = false;
    });
    const started = Date.now();
    let beat = started;
    await stream.writeSSE({ event: "ready", data: JSON.stringify({ lastId }), retry: 3_000 });
    while (open && Date.now() - started < 55_000) {
      const rows = await withTenant(scope, (tx) => chatLinesAfter(tx, ref.bookingId, lastId));
      for (const m of rows) {
        lastId = m.id;
        await stream.writeSSE({
          id: String(m.id),
          event: "chat",
          data: JSON.stringify({ ...m, createdAt: m.createdAt.toISOString() }),
        });
      }
      if (Date.now() - beat > 15_000) {
        await stream.writeSSE({ event: "ping", data: "" });
        beat = Date.now();
      }
      await stream.sleep(2_000);
    }
  });
});

/* ---------- review form ---------- */

const resolveReview = async (token: string) => {
  const ref = await lookupReview(token);
  if (!ref) throw new ApiError(404, "not_found", "This review link is not valid.");
  return ref;
};

publicSiteRoutes.openapi(
  createRoute({
    method: "get",
    path: "/public/review/{token}",
    tags: ["Reviews (public)"],
    summary: "The review form for one stay",
    request: { params: TokenParams },
    responses: { 200: ok(View("ReviewForm")), ...errorResponses },
  }),
  async (c) => {
    const ref = await resolveReview(c.req.valid("param").token);
    c.header("cache-control", "no-store");
    return c.json(
      await run(() =>
        withTenant({ tenantId: ref.tenantId, propertyId: ref.propertyId }, (tx) =>
          reviewForm(tx, ref),
        ),
      ),
      200,
    );
  },
);

publicSiteRoutes.openapi(
  createRoute({
    method: "post",
    path: "/public/review/{token}",
    tags: ["Reviews (public)"],
    summary: "Leave a 1-5 star review with an optional comment (once per stay)",
    request: {
      params: TokenParams,
      ...jsonBody(
        z.object({
          rating: z.number().int().min(1).max(5),
          comment: z.string().max(REVIEW_MAX_COMMENT).nullish(),
        }),
      ),
    },
    responses: { 201: ok(View("ReviewSubmitted"), "Thank you"), ...errorResponses },
  }),
  async (c) => {
    const ref = await resolveReview(c.req.valid("param").token);
    throttle(c, "review", 10, 10 * 60_000);
    const input = c.req.valid("json");
    const out = await run(() =>
      withTenant({ tenantId: ref.tenantId, propertyId: ref.propertyId }, (tx) =>
        submitReview(tx, ref, input),
      ),
    );
    return c.json(out, 201);
  },
);
