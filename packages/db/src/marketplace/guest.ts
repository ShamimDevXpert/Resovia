import { loadBillingSettings } from "../folios/context";
import {
  amountDueNow,
  balanceAtProperty,
  guestBookingState,
  holdExpiresAt,
  stayTotal,
  type PaymentChoice,
} from "@resovia/core/marketplace";
import { normalizePhone } from "@resovia/core/messaging";
import { todayIn } from "@resovia/core/rates";
import { and, asc, eq, gt, inArray, sql } from "drizzle-orm";
import { getDb, type Db, type Tx } from "../client";
import { changeBookingStatus } from "../bookings/status";
import { ensurePortalToken, portalView } from "../communication/chat";
import { CommsError } from "../communication/common";
import { ensureReviewRequest } from "../communication/reviews";
import { createOnlineBooking } from "../communication/website";
import { writeFolioPayment } from "../folios/payments";
import { bookingRooms, bookings, payments } from "../schema/bookings";
import { websites } from "../schema/communication";
import {
  guestAccounts,
  marketplaceBookings,
  onlinePayments,
  type OnlinePaymentMethod,
  type OnlinePaymentStatus,
} from "../schema/marketplace";
import { roomTypes } from "../schema/rooms";
import { properties } from "../schema/tenancy";
import { withTenant, withUser } from "../with-tenant";
import { accrueCommission } from "./commission";
import {
  MARKETPLACE_ACTOR,
  MarketplaceError,
  newGuestTranId,
  type GuestBookingRef,
  type ListingRef,
} from "./common";
import { listingSettings } from "./listings";

/* ---------- guest accounts (run under withUser) ---------- */

export type GuestAccount = typeof guestAccounts.$inferSelect;

export const getGuestAccount = async (tx: Tx, userId: string) => {
  const [row] = await tx.select().from(guestAccounts).where(eq(guestAccounts.userId, userId));
  return row ?? null;
};

/** Creates the account on first use (a staff user can book as a guest too). */
export const ensureGuestAccount = async (
  tx: Tx,
  user: {
    id: string;
    name: string;
    email: string;
    phoneNumber?: string | null;
    locale?: string | null;
  },
) => {
  const found = await getGuestAccount(tx, user.id);
  if (found) return found;
  const realEmail = user.email.endsWith("@phone.resovia.app") ? null : user.email;
  const [row] = await tx
    .insert(guestAccounts)
    .values({
      userId: user.id,
      fullName: user.name.trim().length >= 2 ? user.name.trim() : "Guest",
      phone: user.phoneNumber ?? null,
      email: realEmail,
      locale: user.locale === "bn" ? "bn" : "en",
    })
    .onConflictDoNothing()
    .returning();
  return row ?? (await getGuestAccount(tx, user.id))!;
};

export const updateGuestAccount = async (
  tx: Tx,
  userId: string,
  patch: { fullName?: string; phone?: string | null; email?: string | null; locale?: "en" | "bn" },
) => {
  const set: Partial<typeof guestAccounts.$inferInsert> = { updatedAt: new Date() };
  if (patch.fullName !== undefined) {
    const name = patch.fullName.trim();
    if (name.length < 2 || name.length > 120) {
      throw new MarketplaceError("invalid_request", "Enter your full name.");
    }
    set.fullName = name;
  }
  if (patch.phone !== undefined) {
    if (patch.phone === null || patch.phone.trim() === "") set.phone = null;
    else {
      const phone = normalizePhone(patch.phone);
      if (!phone) throw new MarketplaceError("invalid_request", "Enter a valid mobile number.");
      set.phone = phone;
    }
  }
  if (patch.email !== undefined) set.email = patch.email?.trim().toLowerCase() || null;
  if (patch.locale) set.locale = patch.locale;
  const [row] = await tx
    .update(guestAccounts)
    .set(set)
    .where(eq(guestAccounts.userId, userId))
    .returning();
  if (!row) throw new MarketplaceError("not_found", "Account not found.");
  return row;
};

export const accountJson = (a: GuestAccount) => ({
  userId: a.userId,
  fullName: a.fullName,
  phone: a.phone,
  email: a.email,
  locale: a.locale,
});

/* ---------- booking ---------- */

export type MarketplaceBookingInput = {
  checkIn: string;
  checkOut: string;
  rooms: { roomTypeId: string; adults: number; children: number }[];
  choice: PaymentChoice;
  promoCode?: string | null;
  notes?: string | null;
};

/**
 * A guest books on the marketplace. The booking is created like a website
 * booking (same availability checks, auto room, GiST guard) but with source
 * "marketplace" and status tentative: it holds the rooms for 30 minutes while
 * the guest pays online. Payment success confirms it; a hold that runs out
 * cancels it and frees the rooms.
 */
export const createMarketplaceBooking = async (
  tx: Tx,
  ref: ListingRef,
  account: GuestAccount,
  input: MarketplaceBookingInput,
  now = new Date(),
) => {
  const listing = await listingSettings(tx, ref.propertyId);
  if (!listing.isListed)
    throw new MarketplaceError("not_listed", "This property is not taking marketplace bookings.");
  if (input.choice === "partial" && !listing.allowPartial) {
    throw new MarketplaceError(
      "invalid_request",
      "This property asks for full payment at booking.",
    );
  }
  if (!account.phone) {
    throw new MarketplaceError(
      "phone_required",
      "Add your mobile number to your account before booking.",
    );
  }
  let created: Awaited<ReturnType<typeof createOnlineBooking>>;
  try {
    created = await createOnlineBooking(
      tx,
      ref,
      {
        checkIn: input.checkIn,
        checkOut: input.checkOut,
        rooms: input.rooms,
        guest: {
          fullName: account.fullName,
          phone: account.phone,
          email: account.email,
          language: account.locale,
        },
        promoCode: input.promoCode,
        notes: input.notes,
      },
      now,
      { source: "marketplace", status: "tentative", actorId: MARKETPLACE_ACTOR },
    );
  } catch (err) {
    if (err instanceof CommsError) {
      throw new MarketplaceError(
        err.code === "booking_refused" ? "booking_refused" : "invalid_request",
        err.message,
        err.details,
      );
    }
    throw err;
  }
  const billing = await loadBillingSettings(tx, ref.propertyId);
  const totals = stayTotal(created.total, {
    vatBps: billing.rates.vatBps,
    serviceChargeBps: billing.rates.serviceChargeBps,
    roundingUnit: billing.roundingUnit,
  });
  if (totals.total <= 0) {
    throw new MarketplaceError(
      "booking_refused",
      "This stay has no price; please contact the property.",
    );
  }
  const dueNow = amountDueNow(totals.total, input.choice, listing.depositBps);
  const [m] = await tx
    .insert(marketplaceBookings)
    .values({
      tenantId: ref.tenantId,
      propertyId: ref.propertyId,
      bookingId: created.id,
      accountUserId: account.userId,
      paymentChoice: input.choice,
      depositBps: listing.depositBps,
      stayTotalPaisa: totals.total,
      dueNowPaisa: dueNow,
      holdExpiresAt: holdExpiresAt(now),
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  return {
    bookingId: created.id,
    code: created.code,
    roomRevenue: created.total,
    stayTotal: totals.total,
    dueNow,
    holdExpiresAt: m!.holdExpiresAt.toISOString(),
    portalToken: created.portalToken,
  };
};

const loadMarketplaceBooking = async (tx: Tx, bookingId: string, forUpdate = false) => {
  const q = tx
    .select({ m: marketplaceBookings, b: bookings })
    .from(marketplaceBookings)
    .innerJoin(bookings, eq(bookings.id, marketplaceBookings.bookingId))
    .where(eq(marketplaceBookings.bookingId, bookingId));
  const [row] = forUpdate ? await q.for("update", { of: marketplaceBookings }) : await q;
  return row ?? null;
};

/**
 * Starts a gateway attempt for the amount due now. Refused once paid or once
 * the hold has run out (the guest books again).
 */
export const startOnlinePayment = async (
  tx: Tx,
  ref: GuestBookingRef,
  accountUserId: string,
  input: { method: OnlinePaymentMethod; gateway: string },
  now = new Date(),
) => {
  const row = await loadMarketplaceBooking(tx, ref.bookingId, true);
  if (!row || row.m.accountUserId !== accountUserId) {
    throw new MarketplaceError("not_found", "Booking not found.");
  }
  if (row.m.paymentState === "paid" || row.m.paymentState === "property_confirmed") {
    throw new MarketplaceError("already_paid", "This booking is already paid.");
  }
  if (row.m.paymentState !== "awaiting_payment" || row.m.holdExpiresAt <= now) {
    throw new MarketplaceError(
      "hold_expired",
      "The time to pay ran out and the rooms were released. Please book again.",
    );
  }
  const [attempt] = await tx
    .insert(onlinePayments)
    .values({
      tenantId: ref.tenantId,
      propertyId: ref.propertyId,
      bookingId: ref.bookingId,
      tranId: newGuestTranId(),
      accountUserId,
      paymentChoice: row.m.paymentChoice,
      amountPaisa: row.m.dueNowPaisa,
      method: input.method,
      gateway: input.gateway,
      createdAt: now,
    })
    .returning();
  return { tranId: attempt!.tranId, amount: attempt!.amountPaisa, code: row.b.code };
};

export type GatewayOutcome = {
  tranId: string;
  status: Exclude<OnlinePaymentStatus, "pending" | "expired">;
  amountPaisa?: number | null;
  gatewayRef?: string | null;
  cardType?: string | null;
  raw?: unknown;
};

/** Payment callbacks carry only the tran_id (SECURITY DEFINER, ids only). */
export const onlinePaymentRef = async (
  tranId: string,
  db: Db = getDb(),
): Promise<GuestBookingRef | null> => {
  if (!/^[A-Za-z0-9]{10,40}$/.test(tranId)) return null;
  const res = await db.execute(sql`select * from app.online_payment_ref(${tranId})`);
  const r = res.rows[0] as Record<string, string> | undefined;
  return r
    ? { tenantId: r.tenant_id!, propertyId: r.property_id!, bookingId: r.booking_id! }
    : null;
};

/**
 * Applies the gateway's verdict once. Success writes the money to the folio
 * (method "online", a receipt number, append-only), confirms the booking and
 * records the commission. Money that arrives after the hold ran out is still
 * recorded, against the released booking, and flagged for a refund.
 */
export const settleOnlinePayment = async (
  tx: Tx,
  ref: GuestBookingRef,
  outcome: GatewayOutcome,
  now = new Date(),
) => {
  const [attempt] = await tx
    .select()
    .from(onlinePayments)
    .where(eq(onlinePayments.tranId, outcome.tranId))
    .for("update");
  if (!attempt) throw new MarketplaceError("not_found", "Unknown transaction.");
  const replay = {
    replay: true as const,
    status: attempt.status,
    needsRefund: false,
    bookingId: attempt.bookingId,
  };
  if (attempt.status !== "pending" && attempt.status !== "expired") return replay;
  if (attempt.status === "expired" && outcome.status !== "succeeded") return replay;

  if (outcome.status !== "succeeded") {
    await tx
      .update(onlinePayments)
      .set({
        status: outcome.status,
        gatewayRef: outcome.gatewayRef ?? null,
        raw: outcome.raw ?? null,
        settledAt: now,
      })
      .where(eq(onlinePayments.id, attempt.id));
    return {
      replay: false as const,
      status: outcome.status,
      needsRefund: false,
      bookingId: attempt.bookingId,
    };
  }
  if (outcome.amountPaisa != null && outcome.amountPaisa !== attempt.amountPaisa) {
    throw new MarketplaceError("amount_mismatch", "The amount paid does not match the booking.", {
      expected: attempt.amountPaisa,
      got: outcome.amountPaisa,
    });
  }
  const ctx = { tenantId: ref.tenantId, userId: MARKETPLACE_ACTOR, now };
  const row = (await loadMarketplaceBooking(tx, attempt.bookingId, true))!;
  const payment = await writeFolioPayment(
    tx,
    {
      propertyId: attempt.propertyId,
      bookingId: attempt.bookingId,
      method: "online",
      amount: attempt.amountPaisa,
      reference:
        `${attempt.gateway.toUpperCase()} ${attempt.tranId}${outcome.gatewayRef ? ` / ${outcome.gatewayRef}` : ""}`.slice(
          0,
          120,
        ),
      isDeposit: true,
    },
    ctx,
  );
  await tx
    .update(onlinePayments)
    .set({
      status: "succeeded",
      gatewayRef: outcome.gatewayRef ?? null,
      cardType: outcome.cardType ?? null,
      raw: outcome.raw ?? null,
      paymentId: payment.id,
      settledAt: now,
    })
    .where(eq(onlinePayments.id, attempt.id));

  const stillHeld = row.m.paymentState === "awaiting_payment" && row.b.status === "tentative";
  if (!stillHeld) {
    // Already paid by another attempt, or released: the money is on the folio as a credit to refund.
    return {
      replay: false as const,
      status: "succeeded" as const,
      needsRefund: true,
      bookingId: attempt.bookingId,
    };
  }
  await tx
    .update(marketplaceBookings)
    .set({ paymentState: "paid", paidAt: now, updatedAt: now })
    .where(eq(marketplaceBookings.bookingId, attempt.bookingId));
  await changeBookingStatus(
    tx,
    {
      propertyId: attempt.propertyId,
      bookingId: attempt.bookingId,
      status: "confirmed",
      expectedVersion: row.b.version,
    },
    ctx,
  );
  await accrueCommission(tx, ctx, attempt.bookingId);
  return {
    replay: false as const,
    status: "succeeded" as const,
    needsRefund: false,
    bookingId: attempt.bookingId,
  };
};

/** Gateway sessions this recent keep a hold alive past its end (the guest may be paying). */
const IN_FLIGHT_MS = 15 * 60_000;

/**
 * Releases unpaid holds that ran out: the booking is cancelled (rooms freed,
 * shows on the calendar), the marketplace record says expired, open gateway
 * attempts are marked expired. A hold whose guest opened the payment page in
 * the last 15 minutes waits one more round.
 */
export const expireHolds = async (tx: Tx, tenantId: string, now = new Date()) => {
  const due = await tx
    .select({ m: marketplaceBookings, b: bookings })
    .from(marketplaceBookings)
    .innerJoin(bookings, eq(bookings.id, marketplaceBookings.bookingId))
    .where(
      and(
        eq(marketplaceBookings.paymentState, "awaiting_payment"),
        sql`${marketplaceBookings.holdExpiresAt} <= ${now}`,
      ),
    )
    .limit(200);
  let expired = 0;
  for (const { m, b } of due) {
    const [inFlight] = await tx
      .select({ id: onlinePayments.id })
      .from(onlinePayments)
      .where(
        and(
          eq(onlinePayments.bookingId, m.bookingId),
          eq(onlinePayments.status, "pending"),
          gt(onlinePayments.createdAt, new Date(now.getTime() - IN_FLIGHT_MS)),
        ),
      )
      .limit(1);
    if (inFlight) continue;
    await tx
      .update(marketplaceBookings)
      .set({ paymentState: "expired", updatedAt: now })
      .where(eq(marketplaceBookings.bookingId, m.bookingId));
    await tx
      .update(onlinePayments)
      .set({ status: "expired", settledAt: now })
      .where(and(eq(onlinePayments.bookingId, m.bookingId), eq(onlinePayments.status, "pending")));
    if (b.status === "tentative") {
      await changeBookingStatus(
        tx,
        {
          propertyId: m.propertyId,
          bookingId: m.bookingId,
          status: "cancelled",
          expectedVersion: b.version,
        },
        { tenantId, userId: MARKETPLACE_ACTOR, now },
      );
    }
    expired += 1;
  }
  return { expired };
};

export const tenantsWithDueHolds = async (now = new Date(), db: Db = getDb()) => {
  const res = await db.execute(sql`select tenant_id from app.marketplace_holds_due(${now})`);
  return (res.rows as { tenant_id: string }[]).map((r) => r.tenant_id);
};

/* ---------- my bookings ---------- */

/** The signed-in guest's own marketplace bookings, ids only, newest first. */
export const myBookingRefs = async (userId: string, db: Db = getDb()) =>
  withUser(
    { userId },
    async (tx) => {
      const res = await tx.execute(sql`select * from app.my_marketplace_bookings()`);
      return (res.rows as Record<string, string>[]).map((r) => ({
        tenantId: r.tenant_id!,
        propertyId: r.property_id!,
        bookingId: r.booking_id!,
      }));
    },
    db,
  );

/** Card data for each of the guest's bookings at one business. */
const bookingCards = async (tx: Tx, bookingIds: string[], now: Date) => {
  if (!bookingIds.length) return [];
  const rows = await tx
    .select({
      m: marketplaceBookings,
      b: bookings,
      p: properties,
      slug: websites.subdomain,
      published: websites.published,
    })
    .from(marketplaceBookings)
    .innerJoin(bookings, eq(bookings.id, marketplaceBookings.bookingId))
    .innerJoin(properties, eq(properties.id, marketplaceBookings.propertyId))
    .leftJoin(websites, eq(websites.propertyId, marketplaceBookings.propertyId))
    .where(inArray(marketplaceBookings.bookingId, bookingIds));
  const paid = await paidByBooking(tx, bookingIds);
  return rows.map(({ m, b, p, slug, published }) => {
    const content = (published ?? {}) as { heroImageUrl?: string | null };
    const paidSoFar = paid.get(b.id) ?? 0;
    return {
      bookingId: b.id,
      code: b.code,
      property: { name: p.name, city: p.city, slug, cover: content.heroImageUrl ?? null },
      checkIn: b.checkIn,
      checkOut: b.checkOut,
      adults: b.adults,
      children: b.children,
      state: guestBookingState({ bookingStatus: b.status, paymentState: m.paymentState }),
      paymentChoice: m.paymentChoice,
      stayTotal: m.stayTotalPaisa,
      dueNow: m.dueNowPaisa,
      paid: paidSoFar,
      balance: balanceAtProperty(m.stayTotalPaisa, paidSoFar),
      holdExpiresAt: m.paymentState === "awaiting_payment" ? m.holdExpiresAt.toISOString() : null,
      payable: m.paymentState === "awaiting_payment" && m.holdExpiresAt > now,
      createdAt: m.createdAt.toISOString(),
    };
  });
};

const paidByBooking = async (tx: Tx, bookingIds: string[]) => {
  const rows = await tx
    .select({
      bookingId: payments.bookingId,
      sum: sql<string>`coalesce(sum(${payments.amountPaisa}), 0)`,
    })
    .from(payments)
    .where(inArray(payments.bookingId, bookingIds))
    .groupBy(payments.bookingId);
  return new Map(rows.map((r) => [r.bookingId!, Number(r.sum)]));
};

/** Every marketplace booking of the guest, across businesses, newest first. */
export const myBookings = async (userId: string, now = new Date(), db: Db = getDb()) => {
  const refs = await myBookingRefs(userId, db);
  const byTenant = new Map<string, string[]>();
  for (const r of refs)
    byTenant.set(r.tenantId, [...(byTenant.get(r.tenantId) ?? []), r.bookingId]);
  const cards = (
    await Promise.all(
      [...byTenant].map(([tenantId, ids]) =>
        withTenant({ tenantId }, (tx) => bookingCards(tx, ids, now), db),
      ),
    )
  ).flat();
  return cards.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
};

/** One of the guest's bookings, if it is theirs (null otherwise). */
export const findMyBooking = async (userId: string, bookingId: string, db: Db = getDb()) =>
  (await myBookingRefs(userId, db)).find((r) => r.bookingId === bookingId) ?? null;

/**
 * The trip page: the booking card, the stay (rooms, hotel contacts), the chat
 * (through the stay page token, so app, web and SMS link share one thread),
 * payments and the review link once the stay has started.
 */
export const myBookingDetail = async (tx: Tx, ref: GuestBookingRef, now = new Date()) => {
  const [card] = await bookingCards(tx, [ref.bookingId], now);
  if (!card) throw new MarketplaceError("not_found", "Booking not found.");
  const stayToken = await ensurePortalToken(tx, ref.tenantId, ref.propertyId, ref.bookingId);
  const stay = await portalView(tx, ref, { markRead: false });
  const rooms = await tx
    .select({ name: roomTypes.name, adults: bookingRooms.adults, children: bookingRooms.children })
    .from(bookingRooms)
    .innerJoin(roomTypes, eq(roomTypes.id, bookingRooms.roomTypeId))
    .where(eq(bookingRooms.bookingId, ref.bookingId))
    .orderBy(asc(bookingRooms.checkIn));
  let reviewToken: string | null = null;
  let reviewed = false;
  if (card.state === "checked_in" || card.state === "completed") {
    const r = await ensureReviewRequest(
      tx,
      { tenantId: ref.tenantId, userId: null },
      ref.propertyId,
      ref.bookingId,
    );
    reviewToken = r.submitted ? null : r.token;
    reviewed = r.submitted;
  }
  const attempts = await tx
    .select()
    .from(onlinePayments)
    .where(eq(onlinePayments.bookingId, ref.bookingId))
    .orderBy(asc(onlinePayments.createdAt));
  const [p] = await tx.select().from(properties).where(eq(properties.id, ref.propertyId));
  return {
    ...card,
    today: todayIn(p!.timezone, now),
    rooms,
    property: { ...card.property, ...stay.property },
    stayToken,
    chatOpen: stay.chatOpen,
    messageCount: stay.messages.length,
    reviewToken,
    reviewed,
    payments: attempts.map((a) => ({
      tranId: a.tranId,
      amount: a.amountPaisa,
      status: a.status,
      method: a.method,
      createdAt: a.createdAt.toISOString(),
    })),
  };
};
