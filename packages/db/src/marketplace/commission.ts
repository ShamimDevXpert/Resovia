import { commissionAmount, commissionRateFor } from "@resovia/core/marketplace";
import { and, desc, eq, gte, lt, sql } from "drizzle-orm";
import type { Tx } from "../client";
import { bookings } from "../schema/bookings";
import { bookingCommissions, marketplaceBookings } from "../schema/marketplace";
import { plans, subscriptions } from "../schema/tenancy";

type Ctx = { tenantId: string; userId: string };

/** The business's plan and its booking commission (basis points). */
export const planCommission = async (tx: Tx) => {
  const [row] = await tx
    .select({ planCode: subscriptions.planCode, bps: plans.bookingCommissionBps })
    .from(subscriptions)
    .innerJoin(plans, eq(plans.code, subscriptions.planCode))
    .limit(1);
  return row ?? { planCode: "starter" as const, bps: 0 };
};

/**
 * Records the commission of a booking once (the unique key makes a replay a
 * no-op). Rate = the plan's rate for marketplace bookings, 0% for every other
 * source; a 0% source writes nothing. Base = room revenue after discount.
 */
export const accrueCommission = async (tx: Tx, ctx: Ctx, bookingId: string) => {
  const [b] = await tx.select().from(bookings).where(eq(bookings.id, bookingId));
  if (!b) return null;
  const plan = await planCommission(tx);
  const rate = commissionRateFor(b.source, plan.bps);
  if (b.source !== "marketplace") return null;
  const base = Number(b.totalPaisa);
  const [row] = await tx
    .insert(bookingCommissions)
    .values({
      tenantId: ctx.tenantId,
      propertyId: b.propertyId,
      bookingId: b.id,
      kind: "accrual",
      source: b.source,
      planCode: plan.planCode,
      rateBps: rate,
      basePaisa: base,
      amountPaisa: commissionAmount(base, rate),
      createdBy: ctx.userId,
    })
    .onConflictDoNothing()
    .returning();
  return row ?? null;
};

/** A cancelled marketplace booking gets its commission reversed (once). */
export const reverseCommission = async (tx: Tx, ctx: Ctx, bookingId: string) => {
  const [accrual] = await tx
    .select()
    .from(bookingCommissions)
    .where(
      and(eq(bookingCommissions.bookingId, bookingId), eq(bookingCommissions.kind, "accrual")),
    );
  if (!accrual) return null;
  const [row] = await tx
    .insert(bookingCommissions)
    .values({
      tenantId: ctx.tenantId,
      propertyId: accrual.propertyId,
      bookingId,
      kind: "reversal",
      source: accrual.source,
      planCode: accrual.planCode,
      rateBps: accrual.rateBps,
      basePaisa: -accrual.basePaisa,
      amountPaisa: -accrual.amountPaisa,
      reversesId: accrual.id,
      createdBy: ctx.userId,
    })
    .onConflictDoNothing()
    .returning();
  return row ?? null;
};

/**
 * Called whenever a booking is cancelled (by staff, the guest's hold running
 * out, or anything else): an unpaid marketplace hold is closed and a paid
 * marketplace booking's commission is reversed.
 */
export const onBookingCancelled = async (tx: Tx, ctx: Ctx, bookingId: string, now = new Date()) => {
  await tx
    .update(marketplaceBookings)
    .set({ paymentState: "cancelled", updatedAt: now })
    .where(
      and(
        eq(marketplaceBookings.bookingId, bookingId),
        eq(marketplaceBookings.paymentState, "awaiting_payment"),
      ),
    );
  return reverseCommission(tx, ctx, bookingId);
};

/** Commission rows of a property for a month (YYYY-MM, UTC), newest first, with totals. */
export const listCommissions = async (tx: Tx, propertyId: string, month: string) => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const from = new Date(Date.UTC(y, m - 1, 1));
  const to = new Date(Date.UTC(y, m, 1));
  const rows = await tx
    .select({
      id: bookingCommissions.id,
      kind: bookingCommissions.kind,
      bookingId: bookingCommissions.bookingId,
      code: bookings.code,
      planCode: bookingCommissions.planCode,
      rateBps: bookingCommissions.rateBps,
      basePaisa: bookingCommissions.basePaisa,
      amountPaisa: bookingCommissions.amountPaisa,
      createdAt: bookingCommissions.createdAt,
    })
    .from(bookingCommissions)
    .innerJoin(bookings, eq(bookings.id, bookingCommissions.bookingId))
    .where(
      and(
        eq(bookingCommissions.propertyId, propertyId),
        gte(bookingCommissions.createdAt, from),
        lt(bookingCommissions.createdAt, to),
      ),
    )
    .orderBy(desc(bookingCommissions.createdAt));
  const [bySource] = await tx
    .select({
      marketplace: sql<number>`count(*) filter (where ${bookings.source} = 'marketplace')::int`,
      other: sql<number>`count(*) filter (where ${bookings.source} <> 'marketplace')::int`,
    })
    .from(bookings)
    .where(
      and(
        eq(bookings.propertyId, propertyId),
        gte(bookings.createdAt, from),
        lt(bookings.createdAt, to),
      ),
    );
  return {
    month,
    items: rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })),
    totals: {
      base: rows.reduce((a, r) => a + r.basePaisa, 0),
      commission: rows.reduce((a, r) => a + r.amountPaisa, 0),
      marketplaceBookings: bySource?.marketplace ?? 0,
      /** Walk-in, phone, reception, website and other bookings: 0% commission. */
      otherBookings: bySource?.other ?? 0,
    },
  };
};

/**
 * Staff confirmed an unpaid marketplace booking by hand (the guest paid at the
 * desk, say): the hold stops and the booking's commission is recorded, since
 * the marketplace still brought the guest.
 */
export const onBookingConfirmed = async (tx: Tx, ctx: Ctx, bookingId: string, now = new Date()) => {
  const [m] = await tx
    .update(marketplaceBookings)
    .set({ paymentState: "property_confirmed", updatedAt: now })
    .where(
      and(
        eq(marketplaceBookings.bookingId, bookingId),
        eq(marketplaceBookings.paymentState, "awaiting_payment"),
      ),
    )
    .returning();
  return m ? accrueCommission(tx, ctx, bookingId) : null;
};
