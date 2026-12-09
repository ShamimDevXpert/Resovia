import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import {
  CHAT_TOPIC,
  chatInbox,
  chatThread,
  ensureReviewRequest,
  guestProfile,
  latestPropertyEventId,
  listGuestProfiles,
  listReviews,
  publishReview,
  readPropertyEvents,
  replyToReview,
  REVIEW_TOPIC,
  sendStaffChat,
  unreadChatCount,
  updateGuestProfile,
} from "@resovia/db";
import { streamSSE } from "hono/streaming";
import { moduleGuard } from "../lib/module-guard";
import { appUrl } from "../lib/site-config";
import type { AppEnv } from "../types";
import { actorOf, jsonBody, ok, pathParam, PropertyParams, run, View } from "./comms-common";
import { errorResponses } from "./schemas";

/** Guests & Chat: guest profiles with stay history, chat per booking, reviews. */
export const guestsChat = new OpenAPIHono<AppEnv>();

const P = "/properties/:propertyId";
for (const p of [
  "/guest-profiles",
  "/guest-profiles/:guestId",
  "/chat",
  // Also guards /chat/unread and /chat/events (same depth).
  "/chat/:bookingId",
  "/reviews",
  "/reviews/request",
  "/reviews/:reviewId/reply",
  "/reviews/:reviewId/publish",
]) {
  guestsChat.use(
    `${P}${p}`,
    ...moduleGuard({ read: "guests:read", write: "guests:write", feature: "guests" }),
  );
}

const tag = ["Guests & Chat"];
const path = (p: string) => `/properties/{propertyId}${p}`;
const GuestParams = PropertyParams.extend({ guestId: pathParam("guestId") });
const BookingParams = PropertyParams.extend({ bookingId: pathParam("bookingId") });
const ReviewParams = PropertyParams.extend({ reviewId: pathParam("reviewId") });

/* ---------- guest profiles ---------- */

guestsChat.openapi(
  createRoute({
    method: "get",
    path: path("/guest-profiles"),
    tags: tag,
    summary: "Guests who stayed or booked here, with stays, nights, spend and rating",
    request: {
      params: PropertyParams,
      query: z.object({
        q: z.string().max(80).optional(),
        filter: z.enum(["all", "returning", "vip", "in_house", "upcoming"]).optional(),
        limit: z.coerce.number().int().min(1).max(200).optional(),
        offset: z.coerce.number().int().min(0).max(100_000).optional(),
      }),
    },
    responses: { 200: ok(View("GuestProfiles")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const q = c.req.valid("query");
    return c.json(await run(() => c.var.tx((tx) => listGuestProfiles(tx, propertyId, q))), 200);
  },
);

guestsChat.openapi(
  createRoute({
    method: "get",
    path: path("/guest-profiles/{guestId}"),
    tags: tag,
    summary: "One guest: details, every stay here, reviews and messages sent",
    request: { params: GuestParams },
    responses: { 200: ok(View("GuestProfile")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, guestId } = c.req.valid("param");
    return c.json(await run(() => c.var.tx((tx) => guestProfile(tx, propertyId, guestId))), 200);
  },
);

guestsChat.openapi(
  createRoute({
    method: "patch",
    path: path("/guest-profiles/{guestId}"),
    tags: tag,
    summary: "Edit a guest's details, VIP flag, language and notes",
    request: {
      params: GuestParams,
      ...jsonBody(
        z
          .object({
            fullName: z.string().trim().min(1).max(120).optional(),
            phone: z.string().trim().max(30).nullish(),
            email: z.union([z.email().max(200), z.literal("")]).nullish(),
            nationality: z
              .string()
              .regex(/^[A-Za-z]{2}$/)
              .nullish(),
            address: z.string().max(300).nullish(),
            isVip: z.boolean().optional(),
            language: z.enum(["en", "bn"]).nullish(),
            notes: z.string().max(1000).nullish(),
          })
          .openapi("GuestPatch"),
      ),
    },
    responses: { 200: ok(View("GuestUpdated")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, guestId } = c.req.valid("param");
    const patch = c.req.valid("json");
    const out = await run(() =>
      c.var.tx((tx) => updateGuestProfile(tx, actorOf(c), propertyId, guestId, patch)),
    );
    c.set("audit", {
      action: "guest.updated",
      entity: "guest",
      entityId: guestId,
      before: out.before,
      after: out.after,
    });
    return c.json({ id: guestId }, 200);
  },
);

/* ---------- chat ---------- */

guestsChat.openapi(
  createRoute({
    method: "get",
    path: path("/chat"),
    tags: tag,
    summary: "Chat inbox: one conversation per booking, unread first",
    request: {
      params: PropertyParams,
      query: z.object({
        filter: z.enum(["active", "unread", "all"]).optional(),
        q: z.string().max(80).optional(),
      }),
    },
    responses: { 200: ok(View("ChatInbox")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const q = c.req.valid("query");
    return c.json(await run(() => c.var.tx((tx) => chatInbox(tx, propertyId, q))), 200);
  },
);

guestsChat.openapi(
  createRoute({
    method: "get",
    path: path("/chat/unread"),
    tags: tag,
    summary: "Unread guest messages at the property",
    request: { params: PropertyParams },
    responses: { 200: ok(z.object({ unread: z.number() })), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    return c.json({ unread: await c.var.tx((tx) => unreadChatCount(tx, propertyId)) }, 200);
  },
);

const POLL_MS = 1_500;
const MAX_STREAM_MS = 55_000;

/** Live chat and review updates for the property (SSE over property_events). */
guestsChat.get(`${P}/chat/events`, async (c) => {
  const propertyId = c.req.param("propertyId");
  const header = c.req.header("last-event-id") ?? c.req.query("after");
  const tx = c.var.tx;
  let lastId =
    header && /^\d+$/.test(header)
      ? Number(header)
      : await tx((t) => latestPropertyEventId(t, propertyId));
  c.header("cache-control", "no-store");
  c.header("x-accel-buffering", "no");
  return streamSSE(c, async (stream) => {
    let open = true;
    stream.onAbort(() => {
      open = false;
    });
    const started = Date.now();
    let beat = started;
    await stream.writeSSE({ event: "ready", data: JSON.stringify({ lastId }), retry: 2_000 });
    while (open && Date.now() - started < MAX_STREAM_MS) {
      const rows = await tx((t) => readPropertyEvents(t, propertyId, lastId));
      for (const row of rows) {
        lastId = row.id;
        if (row.topic !== CHAT_TOPIC && row.topic !== REVIEW_TOPIC) continue;
        await stream.writeSSE({
          id: String(row.id),
          event: row.topic === CHAT_TOPIC ? "chat" : "review",
          data: JSON.stringify({ bookingId: row.entityId, messageId: row.version }),
        });
      }
      if (Date.now() - beat > 15_000) {
        await stream.writeSSE({ event: "ping", data: "" });
        beat = Date.now();
      }
      await stream.sleep(POLL_MS);
    }
  });
});

guestsChat.openapi(
  createRoute({
    method: "get",
    path: path("/chat/{bookingId}"),
    tags: tag,
    summary: "One conversation; opening it marks the guest's messages read",
    request: {
      params: BookingParams,
      query: z.object({ afterId: z.coerce.number().int().min(0).optional() }),
    },
    responses: { 200: ok(View("ChatThread")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, bookingId } = c.req.valid("param");
    const { afterId } = c.req.valid("query");
    const data = await run(() =>
      c.var.tx((tx) => chatThread(tx, actorOf(c), propertyId, bookingId, { afterId })),
    );
    return c.json({ ...data, portalUrl: `${appUrl()}/stay/${data.portalToken}` }, 200);
  },
);

guestsChat.openapi(
  createRoute({
    method: "post",
    path: path("/chat/{bookingId}"),
    tags: tag,
    summary: "Write to the guest; it appears on their stay page at once",
    request: {
      params: BookingParams,
      ...jsonBody(z.object({ body: z.string().min(1).max(2000) }).openapi("ChatMessageInput")),
    },
    responses: { 201: ok(View("ChatMessage"), "Sent"), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, bookingId } = c.req.valid("param");
    const { body } = c.req.valid("json");
    const actor = actorOf(c);
    const m = await run(() =>
      c.var.tx((tx) => sendStaffChat(tx, actor, propertyId, bookingId, body)),
    );
    c.set("audit", {
      action: "chat.sent",
      entity: "booking",
      entityId: bookingId,
      after: { messageId: m.id },
    });
    return c.json(m, 201);
  },
);

/* ---------- reviews ---------- */

guestsChat.openapi(
  createRoute({
    method: "get",
    path: path("/reviews"),
    tags: tag,
    summary: "Reviews guests left, with the average and a 1-5 star breakdown",
    request: {
      params: PropertyParams,
      query: z.object({
        filter: z.enum(["all", "unanswered", "published", "low"]).optional(),
        guestId: z.uuid().optional(),
      }),
    },
    responses: { 200: ok(View("Reviews")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const q = c.req.valid("query");
    return c.json(await run(() => c.var.tx((tx) => listReviews(tx, propertyId, q))), 200);
  },
);

guestsChat.openapi(
  createRoute({
    method: "post",
    path: path("/reviews/request"),
    tags: tag,
    summary: "Get the review link for a stay (to share by hand)",
    request: { params: PropertyParams, ...jsonBody(z.object({ bookingId: z.uuid() })) },
    responses: { 200: ok(View("ReviewLink")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const { bookingId } = c.req.valid("json");
    const r = await run(() =>
      c.var.tx((tx) => ensureReviewRequest(tx, actorOf(c), propertyId, bookingId)),
    );
    c.set("audit", { action: "review.requested", entity: "booking", entityId: bookingId });
    return c.json({ url: `${appUrl()}/review/${r.token}`, submitted: r.submitted }, 200);
  },
);

guestsChat.openapi(
  createRoute({
    method: "post",
    path: path("/reviews/{reviewId}/reply"),
    tags: tag,
    summary: "Reply to a review (shown under it on the website when published); empty clears",
    request: {
      params: ReviewParams,
      ...jsonBody(z.object({ reply: z.string().max(2000).nullable() })),
    },
    responses: { 200: ok(View("ReviewReplied")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, reviewId } = c.req.valid("param");
    const { reply } = c.req.valid("json");
    const out = await run(() =>
      c.var.tx((tx) => replyToReview(tx, actorOf(c), propertyId, reviewId, reply)),
    );
    c.set("audit", {
      action: "review.replied",
      entity: "guest_review",
      entityId: reviewId,
      after: out,
    });
    return c.json(out, 200);
  },
);

guestsChat.openapi(
  createRoute({
    method: "post",
    path: path("/reviews/{reviewId}/publish"),
    tags: tag,
    summary: "Show or hide a review on the website",
    request: { params: ReviewParams, ...jsonBody(z.object({ published: z.boolean() })) },
    responses: { 200: ok(View("ReviewPublished")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, reviewId } = c.req.valid("param");
    const { published } = c.req.valid("json");
    const out = await run(() =>
      c.var.tx((tx) => publishReview(tx, propertyId, reviewId, published)),
    );
    c.set("audit", {
      action: published ? "review.published" : "review.hidden",
      entity: "guest_review",
      entityId: reviewId,
    });
    return c.json(out, 200);
  },
);
