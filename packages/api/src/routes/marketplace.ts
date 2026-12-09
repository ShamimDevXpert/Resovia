import { createHash, timingSafeEqual } from "node:crypto";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { featuresFor, type PlanCode } from "@resovia/core";
import {
  normalizePlace,
  placeMatches,
  POPULAR_CITIES,
  SEARCH_MAX_CANDIDATES,
  SEARCH_PAGE_SIZE,
  SEARCH_SORTS,
  sortListings,
} from "@resovia/core/marketplace";
import { MAX_ONLINE_ROOMS } from "@resovia/core/website";
import {
  accountJson,
  BookingError,
  createMarketplaceBooking,
  CommsError,
  ensureGuestAccount,
  expireHolds,
  findMyBooking,
  getDb,
  getListingAdmin,
  listCommissions,
  listingCard,
  listingPage,
  loadBillingStatus,
  lookupListing,
  marketplaceDirectory,
  MarketplaceError,
  myBookingDetail,
  myBookings,
  onlinePaymentRef,
  saveListing,
  schema,
  settleOnlinePayment,
  startOnlinePayment,
  tenantsWithDueHolds,
  updateGuestAccount,
  withTenant,
  withUser,
  type DirectoryRow,
  type GuestBookingRef,
  type ListingRef,
} from "@resovia/db";
import { and, eq, lt } from "drizzle-orm";
import type { Context } from "hono";
import { getAuth, isValidPhone, normalizePhone, phoneEmail } from "../auth";
import { deliverSoon } from "../jobs/messages";
import { appBaseUrl, GatewayUnavailable } from "../lib/billing-gateway";
import { ApiError } from "../lib/errors";
import { getGuestGateway, guestGatewayMode } from "../lib/guest-gateway";
import { moduleGuard } from "../lib/module-guard";
import { sha256 } from "../lib/tokens";
import { requireAuth } from "../middleware";
import type { AppEnv, AuthUser } from "../types";
import { STATUS_FOR } from "./bookings";
import { commsApiError, jsonBody, ok, PropertyParams, View } from "./comms-common";
import { errorResponses } from "./schemas";

/**
 * The Resovia marketplace (resovia.app/stays and the Guest app): search across
 * listed properties, property pages, guest accounts, booking with full or
 * partial online payment, my bookings, and the staff-side listing settings and
 * commission ledger. Search and property pages need no sign-in; booking does.
 */
export const marketplace = new OpenAPIHono<AppEnv>();

/* ---------- errors ---------- */

const MKT_STATUS: Record<MarketplaceError["code"], 404 | 409 | 410 | 422> = {
  not_found: 404,
  invalid_request: 422,
  not_listed: 404,
  website_not_live: 409,
  booking_refused: 409,
  phone_required: 422,
  hold_expired: 410,
  already_paid: 409,
  payment_closed: 409,
  amount_mismatch: 409,
};

const run = async <T>(fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof MarketplaceError) {
      throw new ApiError(MKT_STATUS[err.code], err.code, err.message, err.details);
    }
    if (err instanceof BookingError) {
      throw new ApiError(STATUS_FOR[err.code], err.code, err.message, err.details);
    }
    if (err instanceof CommsError) throw commsApiError(err)!;
    if (err instanceof GatewayUnavailable) {
      throw new ApiError(503, "gateway_unavailable", err.message);
    }
    throw err;
  }
};

/* ---------- plan gate ---------- */

/** Whether a business can take marketplace bookings now: website + bookings in plan, not read-only. */
const bookable = async (tenantId: string) => {
  const { sub, status } = await withTenant({ tenantId }, (tx) => loadBillingStatus(tx));
  const features = featuresFor({
    planCode: (sub?.planCode ?? "starter") as PlanCode,
    status: sub?.status ?? "trial",
    customFeatures: sub?.customFeatures ?? [],
  });
  return {
    listed: features.has("website"),
    canBook: features.has("website") && features.has("bookings") && !status?.readOnly,
  };
};

const resolveListing = async (slug: string): Promise<ListingRef & { canBook: boolean }> => {
  const ref = await lookupListing(slug.toLowerCase());
  if (!ref) throw new ApiError(404, "not_found", "This place is not on Resovia.");
  const gate = await bookable(ref.tenantId);
  if (!gate.listed) throw new ApiError(404, "not_found", "This place is not on Resovia.");
  return { ...ref, canBook: gate.canBook };
};

const inListing = <T>(ref: ListingRef, fn: Parameters<typeof withTenant<T>>[1]) =>
  run(() => withTenant({ tenantId: ref.tenantId, propertyId: ref.propertyId }, fn));

/* ---------- small guards ---------- */

const hits = new Map<string, number[]>();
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

/** Runs `fn` with at most `n` in flight. */
const mapLimit = async <T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> => {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) {
        const k = i++;
        out[k] = await fn(items[k]!);
      }
    }),
  );
  return out;
};

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Slug = z
  .string()
  .regex(/^[a-z0-9-]{3,40}$/i)
  .openapi({ param: { name: "slug", in: "path" } });
const BookingParams = z.object({
  bookingId: z.uuid().openapi({ param: { name: "bookingId", in: "path" } }),
});
const StayQueryParams = z.object({
  checkIn: IsoDate.optional(),
  checkOut: IsoDate.optional(),
  adults: z.coerce.number().int().min(1).max(20).default(2),
  children: z.coerce.number().int().min(0).max(10).default(0),
});
const stayOf = (q: z.infer<typeof StayQueryParams>) => {
  if (!q.checkIn || !q.checkOut) return null;
  if (q.checkOut <= q.checkIn)
    throw new ApiError(422, "invalid_request", "Departure must be after arrival.");
  return { checkIn: q.checkIn, checkOut: q.checkOut, adults: q.adults, children: q.children };
};

const pub = ["Marketplace (public)"];
const guestTag = ["Marketplace (guest)"];

/* ---------- search ---------- */

marketplace.openapi(
  createRoute({
    method: "get",
    path: "/marketplace/search",
    tags: pub,
    summary: "Search listed properties by city, area or name, with dates and party for live prices",
    request: {
      query: StayQueryParams.extend({
        q: z.string().max(80).optional(),
        sort: z.enum(SEARCH_SORTS).default("recommended"),
        page: z.coerce.number().int().min(1).max(50).default(1),
      }),
    },
    responses: { 200: ok(View("MarketplaceSearch")), ...errorResponses },
  }),
  async (c) => {
    const query = c.req.valid("query");
    const stay = stayOf(query);
    const dir = await marketplaceDirectory();
    const gates = new Map<string, Awaited<ReturnType<typeof bookable>>>();
    for (const t of new Set(dir.map((d) => d.tenantId))) gates.set(t, await bookable(t));
    const visible = dir.filter((d) => gates.get(d.tenantId)?.listed);
    const matched = visible
      .filter((d) => placeMatches(query.q ?? "", d))
      .slice(0, SEARCH_MAX_CANDIDATES);
    const cards = await mapLimit(matched, 6, async (d: DirectoryRow) => {
      const card = await run(() =>
        withTenant({ tenantId: d.tenantId, propertyId: d.propertyId }, (tx) =>
          listingCard(tx, d.propertyId, stay),
        ),
      ).catch(() => null);
      if (!card) return null;
      return {
        propertyId: d.propertyId,
        slug: d.slug,
        name: d.name,
        type: d.type,
        city: d.city,
        area: d.area,
        rating: d.rating,
        reviewCount: d.reviewCount,
        ...card,
        available: card.available && Boolean(gates.get(d.tenantId)?.canBook),
      };
    });
    const sorted = sortListings(
      cards.filter((x): x is NonNullable<typeof x> => x !== null),
      query.sort,
    );
    const start = (query.page - 1) * SEARCH_PAGE_SIZE;
    const counts = new Map<string, number>();
    for (const d of visible) {
      const key = normalizePlace(d.city);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    c.header("cache-control", stay ? "no-store" : "public, max-age=30, stale-while-revalidate=120");
    return c.json(
      {
        q: query.q ?? "",
        stay,
        sort: query.sort,
        page: query.page,
        pageSize: SEARCH_PAGE_SIZE,
        total: sorted.length,
        items: sorted
          .slice(start, start + SEARCH_PAGE_SIZE)
          .map(({ propertyId: _id, ...rest }) => rest),
        destinations: POPULAR_CITIES.map((city) => ({
          ...city,
          count: counts.get(normalizePlace(city.en)) ?? 0,
        })),
      },
      200,
    );
  },
);

marketplace.openapi(
  createRoute({
    method: "get",
    path: "/marketplace/properties/{slug}",
    tags: pub,
    summary:
      "A property page: photos, rooms, reviews, payment options and, with dates, live availability",
    request: { params: z.object({ slug: Slug }), query: StayQueryParams },
    responses: { 200: ok(View("MarketplaceProperty")), ...errorResponses },
  }),
  async (c) => {
    const { slug } = c.req.valid("param");
    const stay = stayOf(c.req.valid("query"));
    const ref = await resolveListing(slug);
    const page = await inListing(ref, (tx) => listingPage(tx, ref, stay));
    c.header("cache-control", stay ? "no-store" : "public, max-age=30, stale-while-revalidate=120");
    return c.json({ slug: slug.toLowerCase(), ...page, bookingEnabled: ref.canBook }, 200);
  },
);

/* ---------- guest accounts ---------- */

const userOf = (c: Context<AppEnv>): AuthUser => {
  const u = c.get("user");
  if (!u) throw new ApiError(401, "unauthenticated", "Sign in to continue.");
  return u;
};

const SignUp = z
  .object({
    name: z.string().trim().min(2).max(100),
    email: z.email().max(200).optional(),
    phone: z.string().max(30).optional(),
    password: z.string().min(8).max(128),
    locale: z.enum(["en", "bn"]).default("en"),
  })
  .refine((b) => b.email || b.phone, {
    message: "Give an email or a mobile number",
    path: ["email"],
  })
  .openapi("GuestSignUp");

marketplace.openapi(
  createRoute({
    method: "post",
    path: "/guest/signup",
    tags: guestTag,
    summary:
      "Create a guest account (email or mobile + password). Sets the session cookie and returns a bearer token for the app.",
    request: jsonBody(SignUp),
    responses: { 201: ok(View("GuestAccountCreated"), "Created"), ...errorResponses },
  }),
  async (c) => {
    throttle(c, "guest-signup", 10, 10 * 60_000);
    const body = c.req.valid("json");
    const phone = body.phone ? normalizePhone(body.phone) : null;
    if (phone && !isValidPhone(phone))
      throw new ApiError(422, "bad_phone", "Enter a valid mobile number.");
    if (phone) {
      const [taken] = await getDb()
        .select({ id: schema.user.id })
        .from(schema.user)
        .where(eq(schema.user.phoneNumber, phone));
      if (taken)
        throw new ApiError(
          409,
          "phone_taken",
          "This mobile number already has an account. Sign in instead.",
        );
    }
    const res = await getAuth().api.signUpEmail({
      body: {
        name: body.name,
        email: body.email ?? phoneEmail(phone!),
        password: body.password,
        locale: body.locale,
      },
      headers: c.req.raw.headers,
      asResponse: true,
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { message?: string; code?: string };
      throw new ApiError(
        res.status === 422 ? 409 : 400,
        err.code?.toLowerCase() ?? "signup_failed",
        err.message ?? "Could not create the account.",
      );
    }
    const { user } = (await res.json()) as { user: { id: string } };
    for (const cookie of res.headers.getSetCookie())
      c.header("set-cookie", cookie, { append: true });
    const token = res.headers.get("set-auth-token");
    if (token) c.header("set-auth-token", token);
    if (phone)
      await getDb()
        .update(schema.user)
        .set({ phoneNumber: phone })
        .where(eq(schema.user.id, user.id));
    const account = await withUser({ userId: user.id }, (tx) =>
      ensureGuestAccount(tx, {
        id: user.id,
        name: body.name,
        email: body.email ?? phoneEmail(phone!),
        phoneNumber: phone,
        locale: body.locale,
      }),
    );
    return c.json({ account: accountJson(account), token }, 201);
  },
);

marketplace.use("/guest/me", requireAuth);
marketplace.use("/guest/bookings", requireAuth);
marketplace.use("/guest/bookings/*", requireAuth);

const myAccount = (u: AuthUser) => withUser({ userId: u.id }, (tx) => ensureGuestAccount(tx, u));

marketplace.openapi(
  createRoute({
    method: "get",
    path: "/guest/me",
    tags: guestTag,
    summary: "The signed-in guest's account (created on first use for any Resovia user)",
    responses: { 200: ok(View("GuestAccount")), ...errorResponses },
  }),
  async (c) => c.json(accountJson(await myAccount(userOf(c))), 200),
);

marketplace.openapi(
  createRoute({
    method: "patch",
    path: "/guest/me",
    tags: guestTag,
    summary: "Change name, mobile, email or language",
    request: jsonBody(
      z.object({
        fullName: z.string().max(120).optional(),
        phone: z.string().max(30).nullable().optional(),
        email: z
          .union([z.email().max(200), z.literal("")])
          .nullable()
          .optional(),
        locale: z.enum(["en", "bn"]).optional(),
      }),
    ),
    responses: { 200: ok(View("GuestAccount")), ...errorResponses },
  }),
  async (c) => {
    const u = userOf(c);
    await myAccount(u);
    const patch = c.req.valid("json");
    const row = await run(() =>
      withUser({ userId: u.id }, (tx) => updateGuestAccount(tx, u.id, patch)),
    );
    return c.json(accountJson(row), 200);
  },
);

/* ---------- idempotency for guest writes ---------- */

/**
 * Guest writes are idempotent per account: the key is stored in the booked
 * business's idempotency table (its RLS) as "guest:<user>:<key>", so a retry
 * of a booking request returns the first answer instead of booking twice.
 */
const guestIdempotent = async (
  c: Context<AppEnv>,
  tenantId: string,
  userId: string,
  /** The validated body (the raw one is already read by the validator). */
  input: unknown,
  fn: () => Promise<{ status: 200 | 201; body: unknown }>,
) => {
  const raw = c.req.header("idempotency-key");
  if (!raw) return fn();
  if (raw.length > 120)
    throw new ApiError(400, "bad_idempotency_key", "Idempotency-Key is too long.");
  const key = `guest:${userId}:${raw}`;
  const body = JSON.stringify(input);
  const requestHash = sha256(`${c.req.method} ${c.req.path}\n${body}`);
  const t = schema.idempotencyKeys;
  const where = and(eq(t.tenantId, tenantId), eq(t.key, key));
  const claimed = await withTenant({ tenantId }, async (tx) => {
    await tx.delete(t).where(and(where, lt(t.expiresAt, new Date())));
    const rows = await tx
      .insert(t)
      .values({
        tenantId,
        key,
        method: c.req.method,
        path: c.req.path,
        requestHash,
        lockedAt: new Date(),
      })
      .onConflictDoNothing()
      .returning();
    if (rows.length) return null;
    const [existing] = await tx.select().from(t).where(where);
    return existing ?? null;
  });
  if (claimed) {
    if (claimed.requestHash !== requestHash) {
      throw new ApiError(
        422,
        "idempotency_mismatch",
        "This Idempotency-Key was used with a different request.",
      );
    }
    if (claimed.statusCode == null) {
      throw new ApiError(409, "idempotency_in_progress", "The original request is still running.");
    }
    c.header("idempotent-replayed", "true");
    return { status: claimed.statusCode as 200 | 201, body: claimed.responseBody };
  }
  try {
    const out = await fn();
    await withTenant({ tenantId }, (tx) =>
      tx
        .update(t)
        .set({ statusCode: out.status, responseBody: out.body, lockedAt: null })
        .where(where),
    );
    return out;
  } catch (err) {
    await withTenant({ tenantId }, (tx) => tx.delete(t).where(where));
    throw err;
  }
};

const audit = (
  c: Context<AppEnv>,
  ref: { tenantId: string; propertyId: string },
  actor: string | null,
  action: string,
  entityId: string,
  after: unknown,
) =>
  withTenant({ tenantId: ref.tenantId }, (tx) =>
    tx.insert(schema.auditLogs).values({
      tenantId: ref.tenantId,
      propertyId: ref.propertyId,
      actorUserId: actor,
      action,
      entity: "booking",
      entityId,
      after,
      ip: c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
      userAgent: c.req.header("user-agent") ?? null,
      requestId: c.get("requestId"),
    }),
  );

/* ---------- booking and payment ---------- */

const PayMethod = z.enum(["any", "bkash", "nagad", "card"]).default("any");
const ReturnTo = z.enum(["web", "app"]).default("web");

/** Opens a gateway session for the amount due now and returns where to send the guest. */
const openGateway = async (
  ref: GuestBookingRef,
  user: AuthUser,
  account: { fullName: string; phone: string | null; email: string | null },
  method: z.infer<typeof PayMethod>,
  returnTo: z.infer<typeof ReturnTo>,
) => {
  const gateway = await run(async () => getGuestGateway());
  const started = await inListing(ref, (tx) =>
    startOnlinePayment(tx, ref, user.id, { method, gateway: gateway.name }),
  );
  const base = `${appBaseUrl()}/api/v1/marketplace-gateway/sslcommerz`;
  const back = `?to=${returnTo}&b=${ref.bookingId}`;
  const { redirectUrl } = await run(() =>
    gateway.init({
      tranId: started.tranId,
      amountPaisa: started.amount,
      invoiceNumber: started.code,
      method,
      customer: { name: account.fullName, email: account.email, phone: account.phone },
      product: { name: `Stay ${started.code}`, category: "Hotel booking" },
      urls: {
        success: `${base}/return/success${back}`,
        fail: `${base}/return/fail${back}`,
        cancel: `${base}/return/cancel${back}`,
        ipn: `${base}/ipn`,
      },
      // The web stays on its own origin; the app opens the page in a browser, so it needs the full URL.
      mockPage:
        returnTo === "app"
          ? `${appBaseUrl().replace(/\/$/, "")}/stays/mock-pay`
          : "/stays/mock-pay",
      mockQuery: { to: returnTo, b: ref.bookingId },
    }),
  );
  return { redirectUrl, tranId: started.tranId, amount: started.amount, gateway: gateway.mode };
};

marketplace.openapi(
  createRoute({
    method: "post",
    path: "/guest/bookings",
    tags: guestTag,
    summary:
      "Book a listed property: rooms are held for 30 minutes while the guest pays the full amount or the property's partial share online",
    request: jsonBody(
      z
        .object({
          slug: z.string().regex(/^[a-z0-9-]{3,40}$/i),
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
          choice: z.enum(["full", "partial"]),
          method: PayMethod,
          returnTo: ReturnTo,
          promoCode: z.string().trim().max(40).nullish(),
          notes: z.string().max(500).nullish(),
        })
        .openapi("MarketplaceBooking"),
    ),
    responses: { 201: ok(View("MarketplaceBookingCreated"), "Held; pay next"), ...errorResponses },
  }),
  async (c) => {
    const u = userOf(c);
    throttle(c, "mkt-book", 10, 10 * 60_000);
    const input = c.req.valid("json");
    const listing = await resolveListing(input.slug);
    if (!listing.canBook) {
      throw new ApiError(
        423,
        "booking_paused",
        "This place is not taking online bookings right now.",
      );
    }
    const account = await myAccount(u);
    const out = await guestIdempotent(c, listing.tenantId, u.id, input, async () => {
      const held = await inListing(listing, (tx) =>
        createMarketplaceBooking(tx, listing, account, input),
      );
      const ref = {
        tenantId: listing.tenantId,
        propertyId: listing.propertyId,
        bookingId: held.bookingId,
      };
      await audit(c, ref, u.id, "booking.created", held.bookingId, {
        source: "marketplace",
        code: held.code,
        total: held.stayTotal,
        dueNow: held.dueNow,
        choice: input.choice,
      });
      // The gateway may be down; the booking stays held and the guest can retry from My bookings.
      const pay = await openGateway(ref, u, account, input.method, input.returnTo).catch((err) => {
        if (err instanceof ApiError && err.status === 503) return null;
        throw err;
      });
      return {
        status: 201 as const,
        body: {
          bookingId: held.bookingId,
          code: held.code,
          stayTotal: held.stayTotal,
          dueNow: held.dueNow,
          holdExpiresAt: held.holdExpiresAt,
          payment: pay,
        },
      };
    });
    return c.json(out.body as Record<string, unknown>, 201);
  },
);

marketplace.openapi(
  createRoute({
    method: "get",
    path: "/guest/bookings",
    tags: guestTag,
    summary: "My bookings across every property, newest first",
    responses: { 200: ok(View("MyBookings")), ...errorResponses },
  }),
  async (c) => {
    const u = userOf(c);
    c.header("cache-control", "no-store");
    return c.json({ items: await run(() => myBookings(u.id)) }, 200);
  },
);

const myRef = async (c: Context<AppEnv>, bookingId: string) => {
  const ref = await findMyBooking(userOf(c).id, bookingId);
  if (!ref) throw new ApiError(404, "not_found", "Booking not found.");
  return ref;
};

marketplace.openapi(
  createRoute({
    method: "get",
    path: "/guest/bookings/{bookingId}",
    tags: guestTag,
    summary:
      "One of my bookings: stay, payments, the chat token (use /public/stay/{token}) and the review token once the stay starts",
    request: { params: BookingParams },
    responses: { 200: ok(View("MyBooking")), ...errorResponses },
  }),
  async (c) => {
    const ref = await myRef(c, c.req.valid("param").bookingId);
    c.header("cache-control", "no-store");
    return c.json(await inListing(ref, (tx) => myBookingDetail(tx, ref)), 200);
  },
);

marketplace.openapi(
  createRoute({
    method: "post",
    path: "/guest/bookings/{bookingId}/pay",
    tags: guestTag,
    summary: "Pay (or retry paying) a held booking before its hold runs out",
    request: {
      params: BookingParams,
      ...jsonBody(z.object({ method: PayMethod, returnTo: ReturnTo })),
    },
    responses: { 200: ok(View("PaymentStarted")), ...errorResponses },
  }),
  async (c) => {
    const u = userOf(c);
    const ref = await myRef(c, c.req.valid("param").bookingId);
    const { method, returnTo } = c.req.valid("json");
    throttle(c, "mkt-pay", 20, 10 * 60_000);
    const account = await myAccount(u);
    const out = await guestIdempotent(
      c,
      ref.tenantId,
      u.id,
      { method, returnTo, bookingId: ref.bookingId },
      async () => ({
        status: 200 as const,
        body: await openGateway(ref, u, account, method, returnTo),
      }),
    );
    return c.json(out.body as Record<string, unknown>, 200);
  },
);

/* ---------- gateway outcomes ---------- */

const applyOutcome = async (
  c: Context<AppEnv>,
  tranId: string,
  outcome: Parameters<typeof settleOnlinePayment>[2],
  via: string,
) => {
  const ref = await onlinePaymentRef(tranId);
  if (!ref) return null;
  const r = await inListing(ref, (tx) => settleOnlinePayment(tx, ref, outcome));
  if (!r.replay) {
    await audit(c, ref, null, `booking.online_payment_${r.status}`, ref.bookingId, {
      tranId,
      via,
      needsRefund: r.needsRefund,
    });
    // The booking confirmation (when the property has it on) goes out now.
    if (r.status === "succeeded") await deliverSoon(ref.tenantId);
  }
  return r;
};

marketplace.openapi(
  createRoute({
    method: "post",
    path: "/marketplace/mock/complete",
    tags: pub,
    summary: "Mock gateway only: finish a test payment as paid, failed or cancelled",
    request: jsonBody(
      z.object({
        tranId: z.string().regex(/^[A-Za-z0-9]{10,40}$/),
        outcome: z.enum(["succeeded", "failed", "cancelled"]),
      }),
    ),
    responses: { 200: ok(View("MockPaymentDone")), ...errorResponses },
  }),
  async (c) => {
    if (guestGatewayMode() !== "mock") throw new ApiError(404, "not_found", "No such endpoint.");
    const { tranId, outcome } = c.req.valid("json");
    const ref = await onlinePaymentRef(tranId);
    if (!ref) throw new ApiError(404, "not_found", "Unknown transaction.");
    const amount = await withTenant({ tenantId: ref.tenantId }, async (tx) => {
      const [row] = await tx
        .select({ amount: schema.onlinePayments.amountPaisa })
        .from(schema.onlinePayments)
        .where(eq(schema.onlinePayments.tranId, tranId));
      return row?.amount ?? null;
    });
    const r = await applyOutcome(
      c,
      tranId,
      {
        tranId,
        status: outcome,
        amountPaisa: amount,
        gatewayRef: `MOCK-${tranId}`,
        cardType: "MOCK",
      },
      "mock",
    );
    return c.json({ bookingId: ref.bookingId, status: r?.status ?? outcome }, 200);
  },
);

/** SSLCommerz posts here (IPN and browser returns); never trust the posted status alone. */
export const marketplaceGateway = new OpenAPIHono<AppEnv>();

const formOf = async (req: { parseBody: () => Promise<Record<string, unknown>> }) => {
  const body = await req.parseBody().catch(() => ({}));
  return Object.fromEntries(
    Object.entries(body).filter((e): e is [string, string] => typeof e[1] === "string"),
  );
};

const settleFromForm = async (
  c: Context<AppEnv>,
  form: Record<string, string>,
  hint: "success" | "fail" | "cancel" | "ipn",
) => {
  const tranId = form.tran_id ?? "";
  if (!/^[A-Za-z0-9]{10,40}$/.test(tranId)) return { ok: false as const, reason: "bad_tran" };
  const gatewayStatus = (form.status ?? "").toUpperCase();
  if (hint === "cancel" || gatewayStatus === "CANCELLED") {
    const r = await applyOutcome(c, tranId, { tranId, status: "cancelled", raw: form }, hint);
    return r
      ? { ok: true as const, status: r.status }
      : { ok: false as const, reason: "unknown_tran" };
  }
  if (hint === "fail" || gatewayStatus === "FAILED") {
    const r = await applyOutcome(c, tranId, { tranId, status: "failed", raw: form }, hint);
    return r
      ? { ok: true as const, status: r.status }
      : { ok: false as const, reason: "unknown_tran" };
  }
  if (!form.val_id) return { ok: false as const, reason: "no_val_id" };
  const v = await getGuestGateway().validate(form.val_id);
  if (!v.valid || v.tranId !== tranId) return { ok: false as const, reason: "invalid" };
  if (v.currency && v.currency !== "BDT") return { ok: false as const, reason: "currency" };
  const r = await applyOutcome(
    c,
    tranId,
    {
      tranId,
      status: "succeeded",
      amountPaisa: v.amountPaisa,
      gatewayRef: v.bankTranId ?? form.bank_tran_id ?? form.val_id ?? null,
      cardType: v.cardType ?? form.card_type ?? null,
      raw: v.raw,
    },
    hint,
  );
  return r
    ? { ok: true as const, status: r.status }
    : { ok: false as const, reason: "unknown_tran" };
};

marketplaceGateway.post("/marketplace-gateway/sslcommerz/ipn", async (c) => {
  const form = await formOf(c.req);
  const r = await settleFromForm(c, form, "ipn").catch((err) => {
    console.error("[marketplace] ipn", err);
    return { ok: false as const, reason: "error" };
  });
  return c.json({ ok: r.ok, ...(r.ok ? { status: r.status } : { reason: r.reason }) }, 200);
});

/** Where the guest lands after paying: the trip page on the web, or the app by its link. */
export const returnTarget = (
  to: string | undefined,
  bookingId: string | undefined,
  outcome: string,
) => {
  const id = bookingId && /^[0-9a-f-]{36}$/i.test(bookingId) ? bookingId : null;
  if (to === "app") return `resovia-guest://trips/${id ?? ""}?payment=${outcome}`;
  return id ? `/stays/trips/${id}?payment=${outcome}` : `/stays/trips?payment=${outcome}`;
};

marketplaceGateway.post("/marketplace-gateway/sslcommerz/return/:result", async (c) => {
  const result = c.req.param("result");
  const hint = result === "success" ? "success" : result === "cancel" ? "cancel" : "fail";
  const form = await formOf(c.req);
  let outcome: string = hint === "cancel" ? "cancelled" : "failed";
  try {
    const r = await settleFromForm(c, form, hint);
    if (r.ok) outcome = r.status;
  } catch (err) {
    console.error("[marketplace] gateway return", err);
  }
  return c.redirect(returnTarget(c.req.query("to"), c.req.query("b"), outcome), 303);
});

/* ---------- holds ---------- */

/** Releases unpaid holds everywhere (Inngest every 5 minutes, or POST /cron/marketplace). */
export async function releaseExpiredHolds(now = new Date()) {
  let expired = 0;
  for (const tenantId of await tenantsWithDueHolds(now)) {
    try {
      expired += (await withTenant({ tenantId }, (tx) => expireHolds(tx, tenantId, now))).expired;
    } catch (err) {
      console.error("[marketplace] expire holds", tenantId, err);
    }
  }
  return { expired };
}

const digest = (v: string) => createHash("sha256").update(v).digest();
export const marketplaceCron = new OpenAPIHono<AppEnv>();
marketplaceCron.post("/cron/marketplace", async (c) => {
  const secret = process.env.MARKETPLACE_CRON_SECRET;
  const given = c.req.header("x-cron-secret");
  const byCron = Boolean(secret && given) && timingSafeEqual(digest(given!), digest(secret!));
  if (!byCron && !c.get("user")?.isPlatformAdmin)
    throw new ApiError(404, "not_found", "No such endpoint.");
  return c.json(await releaseExpiredHolds(), 200);
});

/* ---------- staff: listing settings and commission ---------- */

const S = "/properties/:propertyId/marketplace";
for (const p of ["", "/commissions"]) {
  marketplace.use(
    `${S}${p}`,
    ...moduleGuard({ read: "website:read", write: "website:write", feature: "website" }),
  );
}
const staffTag = ["Marketplace (property)"];

marketplace.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/marketplace",
    tags: staffTag,
    summary: "Marketplace listing: listed or not, area, partial payment share, plan commission",
    request: { params: PropertyParams },
    responses: { 200: ok(View("MarketplaceListing")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const data = await run(() => c.var.tx((tx) => getListingAdmin(tx, propertyId)));
    return c.json(
      { ...data, gateway: guestGatewayMode(), canBook: c.get("tenant").features.has("bookings") },
      200,
    );
  },
);

marketplace.openapi(
  createRoute({
    method: "put",
    path: "/properties/{propertyId}/marketplace",
    tags: staffTag,
    summary:
      "List or unlist the property and set how guests pay (full only, or full or a partial share)",
    request: {
      params: PropertyParams,
      ...jsonBody(
        z.object({
          isListed: z.boolean(),
          area: z.string().max(80).nullable().default(null),
          depositBps: z.number().int().min(1000).max(9000),
          allowPartial: z.boolean(),
        }),
      ),
    },
    responses: { 200: ok(View("MarketplaceListing")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const input = c.req.valid("json");
    const t = c.get("tenant");
    const out = await run(() =>
      c.var.tx((tx) =>
        saveListing(tx, { tenantId: t.tenantId, userId: t.userId }, propertyId, input),
      ),
    );
    c.set("audit", {
      action: input.isListed ? "marketplace.listed" : "marketplace.saved",
      entity: "marketplace_listing",
      entityId: propertyId,
      before: out.before,
      after: out.after.settings,
    });
    return c.json(
      { ...out.after, gateway: guestGatewayMode(), canBook: t.features.has("bookings") },
      200,
    );
  },
);

marketplace.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/marketplace/commissions",
    tags: staffTag,
    summary: "Commission on marketplace bookings for a month (other sources are 0%)",
    request: {
      params: PropertyParams,
      query: z.object({
        month: z
          .string()
          .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
          .optional(),
      }),
    },
    responses: { 200: ok(View("MarketplaceCommissions")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const month = c.req.valid("query").month ?? new Date().toISOString().slice(0, 7);
    return c.json(await run(() => c.var.tx((tx) => listCommissions(tx, propertyId, month))), 200);
  },
);
