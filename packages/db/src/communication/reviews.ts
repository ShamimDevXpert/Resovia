import { REVIEW_MAX_COMMENT, summarizeReviews } from "@resovia/core/messaging";
import { and, desc, eq, isNotNull, isNull, sql, type SQL } from "drizzle-orm";
import { getDb, type Db, type Tx } from "../client";
import { appendEvent } from "../bookings/context";
import { bookings, guests } from "../schema/bookings";
import { guestReviews } from "../schema/communication";
import { properties } from "../schema/tenancy";
import { CommsError, newPublicToken, PUBLIC_TOKEN, type CommsActor } from "./common";

export const REVIEW_TOPIC = "review.submitted";

/** The review request of a stay (one per booking), created on first use. */
export const ensureReviewRequest = async (
  tx: Tx,
  actor: CommsActor,
  propertyId: string,
  bookingId: string,
) => {
  const [existing] = await tx
    .select()
    .from(guestReviews)
    .where(eq(guestReviews.bookingId, bookingId));
  if (existing)
    return { id: existing.id, token: existing.token, submitted: !!existing.submittedAt };
  const [b] = await tx
    .select()
    .from(bookings)
    .where(and(eq(bookings.id, bookingId), eq(bookings.propertyId, propertyId)));
  if (!b) throw new CommsError("not_found", "Booking not found.");
  if (b.status === "cancelled" || b.status === "no_show") {
    throw new CommsError("invalid_request", "Only guests who stayed can review.");
  }
  const [row] = await tx
    .insert(guestReviews)
    .values({
      tenantId: actor.tenantId,
      propertyId,
      bookingId,
      guestId: b.guestId,
      token: newPublicToken(),
    })
    .onConflictDoNothing()
    .returning();
  if (row) return { id: row.id, token: row.token, submitted: false };
  const [again] = await tx.select().from(guestReviews).where(eq(guestReviews.bookingId, bookingId));
  return { id: again!.id, token: again!.token, submitted: !!again!.submittedAt };
};

export type ReviewRef = { tenantId: string; propertyId: string; reviewId: string };

export const lookupReview = async (token: string, db: Db = getDb()): Promise<ReviewRef | null> => {
  if (!PUBLIC_TOKEN.test(token)) return null;
  const res = await db.execute(sql`select * from app.find_review(${token})`);
  const r = res.rows[0] as Record<string, string> | undefined;
  return r ? { tenantId: r.tenant_id!, propertyId: r.property_id!, reviewId: r.review_id! } : null;
};

const loadReview = async (tx: Tx, ref: ReviewRef) => {
  const [row] = await tx
    .select({ review: guestReviews, booking: bookings, guest: guests, property: properties })
    .from(guestReviews)
    .innerJoin(bookings, eq(bookings.id, guestReviews.bookingId))
    .innerJoin(guests, eq(guests.id, guestReviews.guestId))
    .innerJoin(properties, eq(properties.id, guestReviews.propertyId))
    .where(eq(guestReviews.id, ref.reviewId));
  if (!row) throw new CommsError("not_found", "This review link is not valid.");
  return row;
};

/** What the public review form shows. */
export const reviewForm = async (tx: Tx, ref: ReviewRef) => {
  const { review: r, booking: b, guest: g, property: p } = await loadReview(tx, ref);
  return {
    propertyName: p.name,
    guestFirstName: g.fullName.split(/\s+/)[0] ?? g.fullName,
    checkIn: b.checkIn,
    checkOut: b.checkOut,
    submitted: !!r.submittedAt,
    rating: r.rating,
    comment: r.comment,
    open: b.status === "checked_in" || b.status === "checked_out",
  };
};

export const submitReview = async (
  tx: Tx,
  ref: ReviewRef,
  input: { rating: number; comment?: string | null },
  now = new Date(),
) => {
  const { review: r, booking: b } = await loadReview(tx, ref);
  if (r.submittedAt)
    throw new CommsError("already_reviewed", "Thank you, your review is already in.");
  if (b.status !== "checked_in" && b.status !== "checked_out") {
    throw new CommsError("review_closed", "Reviews open once your stay has started.");
  }
  if (!Number.isInteger(input.rating) || input.rating < 1 || input.rating > 5) {
    throw new CommsError("invalid_request", "Choose 1 to 5 stars.");
  }
  const comment = input.comment?.trim().slice(0, REVIEW_MAX_COMMENT) || null;
  await tx
    .update(guestReviews)
    .set({ rating: input.rating, comment, submittedAt: now, updatedAt: now })
    .where(and(eq(guestReviews.id, r.id), isNull(guestReviews.submittedAt)));
  await appendEvent(tx, {
    tenantId: ref.tenantId,
    propertyId: ref.propertyId,
    topic: REVIEW_TOPIC,
    entityId: r.id,
    actorUserId: null,
  });
  return { rating: input.rating, comment };
};

/* ---------- staff side ---------- */

export type ReviewFilter = "all" | "unanswered" | "published" | "low";

export const listReviews = async (
  tx: Tx,
  propertyId: string,
  opts: { filter?: ReviewFilter; guestId?: string; limit?: number } = {},
) => {
  const conds: (SQL | undefined)[] = [
    eq(guestReviews.propertyId, propertyId),
    isNotNull(guestReviews.submittedAt),
  ];
  if (opts.guestId) conds.push(eq(guestReviews.guestId, opts.guestId));
  if (opts.filter === "unanswered") conds.push(isNull(guestReviews.reply));
  if (opts.filter === "published") conds.push(eq(guestReviews.isPublished, true));
  if (opts.filter === "low") conds.push(sql`${guestReviews.rating} <= 3`);
  const rows = await tx
    .select({
      review: guestReviews,
      code: bookings.code,
      guestName: guests.fullName,
      checkOut: bookings.checkOut,
    })
    .from(guestReviews)
    .innerJoin(bookings, eq(bookings.id, guestReviews.bookingId))
    .innerJoin(guests, eq(guests.id, guestReviews.guestId))
    .where(and(...conds))
    .orderBy(desc(guestReviews.submittedAt))
    .limit(Math.min(opts.limit ?? 100, 300));
  const all = await tx
    .select({ rating: guestReviews.rating })
    .from(guestReviews)
    .where(and(eq(guestReviews.propertyId, propertyId), isNotNull(guestReviews.submittedAt)));
  const [pending] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(guestReviews)
    .where(and(eq(guestReviews.propertyId, propertyId), isNull(guestReviews.submittedAt)));
  return {
    summary: summarizeReviews(all.map((r) => r.rating!)),
    awaiting: pending?.n ?? 0,
    items: rows.map(({ review: r, code, guestName, checkOut }) => ({
      id: r.id,
      bookingId: r.bookingId,
      bookingCode: code,
      guestId: r.guestId,
      guestName,
      checkOut,
      rating: r.rating!,
      comment: r.comment,
      submittedAt: r.submittedAt!.toISOString(),
      reply: r.reply,
      repliedAt: r.repliedAt?.toISOString() ?? null,
      isPublished: r.isPublished,
    })),
  };
};

const reviewOf = async (tx: Tx, propertyId: string, id: string) => {
  const [r] = await tx
    .select()
    .from(guestReviews)
    .where(and(eq(guestReviews.id, id), eq(guestReviews.propertyId, propertyId)));
  if (!r || !r.submittedAt) throw new CommsError("not_found", "Review not found.");
  return r;
};

export const replyToReview = async (
  tx: Tx,
  actor: CommsActor,
  propertyId: string,
  id: string,
  reply: string | null,
) => {
  await reviewOf(tx, propertyId, id);
  const text = reply?.trim().slice(0, REVIEW_MAX_COMMENT) || null;
  const now = new Date();
  await tx
    .update(guestReviews)
    .set({
      reply: text,
      repliedAt: text ? now : null,
      repliedBy: text ? actor.userId : null,
      updatedAt: now,
    })
    .where(eq(guestReviews.id, id));
  return { id, reply: text };
};

export const publishReview = async (tx: Tx, propertyId: string, id: string, published: boolean) => {
  await reviewOf(tx, propertyId, id);
  await tx
    .update(guestReviews)
    .set({ isPublished: published, updatedAt: new Date() })
    .where(eq(guestReviews.id, id));
  return { id, isPublished: published };
};

/** Reviews the owner chose to show on the website: first name and initial only. */
export const publishedReviews = async (tx: Tx, propertyId: string, limit = 6) => {
  const rows = await tx
    .select({ review: guestReviews, guestName: guests.fullName })
    .from(guestReviews)
    .innerJoin(guests, eq(guests.id, guestReviews.guestId))
    .where(and(eq(guestReviews.propertyId, propertyId), eq(guestReviews.isPublished, true)))
    .orderBy(desc(guestReviews.submittedAt))
    .limit(limit);
  const all = await tx
    .select({ rating: guestReviews.rating })
    .from(guestReviews)
    .where(and(eq(guestReviews.propertyId, propertyId), isNotNull(guestReviews.submittedAt)));
  return {
    summary: summarizeReviews(all.map((r) => r.rating!)),
    items: rows.map(({ review: r, guestName }) => {
      const [first, ...rest] = guestName.trim().split(/\s+/);
      return {
        id: r.id,
        author: rest.length ? `${first} ${rest.at(-1)![0]}.` : first!,
        rating: r.rating!,
        comment: r.comment,
        reply: r.reply,
        submittedAt: r.submittedAt!.toISOString(),
      };
    }),
  };
};
