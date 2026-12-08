import {
  DEFAULT_TAX_FLAGS,
  refundPayment as refundRow,
  reverseLine,
  type FolioLineKind,
  type PaymentMethod,
} from "@resovia/core/folio";
import {
  and,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import type { Tx } from "../client";
import { appendEvent } from "../bookings/context";
import { BookingError } from "../bookings/errors";
import { bookings, guests, payments } from "../schema/bookings";
import { cashboxSessions, folioLines, folios } from "../schema/folios";
import {
  ensureFolio,
  loadBillingSettings,
  nextDocumentNumber,
  postCharges,
  readFolio,
  toFolioLine,
  toFolioPayment,
  type Ctx,
} from "./context";

/* ---------- cashbox seam ---------- */

/**
 * Minimal cashbox seam: a person opens a drawer for a property, cash payments
 * and cash refunds are tied to their open drawer, and they close it. The
 * Cashbox module adds movements, counted cash and the day close on top.
 */
export const currentCashbox = async (tx: Tx, propertyId: string, userId: string) => {
  const [open] = await tx
    .select()
    .from(cashboxSessions)
    .where(
      and(
        eq(cashboxSessions.propertyId, propertyId),
        eq(cashboxSessions.openedBy, userId),
        isNull(cashboxSessions.closedAt),
      ),
    );
  return open ?? null;
};

export const openCashbox = async (
  tx: Tx,
  input: { propertyId: string; openingFloat: number },
  ctx: Ctx,
) => {
  if (!Number.isInteger(input.openingFloat) || input.openingFloat < 0) {
    throw new BookingError("invalid_request", "Enter an opening float of zero or more.");
  }
  const existing = await currentCashbox(tx, input.propertyId, ctx.userId);
  if (existing) return existing;
  const [row] = await tx
    .insert(cashboxSessions)
    .values({
      tenantId: ctx.tenantId,
      propertyId: input.propertyId,
      openedBy: ctx.userId,
      openingFloatPaisa: input.openingFloat,
    })
    .returning();
  return row!;
};

export const closeCashbox = async (
  tx: Tx,
  input: { propertyId: string; countedCash?: number | null },
  ctx: Ctx,
) => {
  const open = await currentCashbox(tx, input.propertyId, ctx.userId);
  if (!open) throw new BookingError("cashbox_closed", "You have no open cashbox.");
  const [row] = await tx
    .update(cashboxSessions)
    .set({
      closedAt: new Date(),
      closedBy: ctx.userId,
      closingCountPaisa: input.countedCash ?? null,
    })
    .where(eq(cashboxSessions.id, open.id))
    .returning();
  return row!;
};

/** Cash in the drawer from payments: float + cash payments - cash refunds. */
export const cashboxSummary = async (tx: Tx, propertyId: string, userId: string) => {
  const open = await currentCashbox(tx, propertyId, userId);
  if (!open) return null;
  const [row] = await tx
    .select({
      cashIn: sql<number>`coalesce(sum(${payments.amountPaisa}) filter (where ${payments.amountPaisa} > 0), 0)::bigint`,
      cashOut: sql<number>`coalesce(-sum(${payments.amountPaisa}) filter (where ${payments.amountPaisa} < 0), 0)::bigint`,
      count: sql<number>`count(*)::int`,
    })
    .from(payments)
    .where(eq(payments.cashboxSessionId, open.id));
  const cashIn = Number(row?.cashIn ?? 0);
  const cashOut = Number(row?.cashOut ?? 0);
  return {
    id: open.id,
    openedAt: open.openedAt.toISOString(),
    openingFloat: open.openingFloatPaisa,
    cashIn,
    cashOut,
    expected: open.openingFloatPaisa + cashIn - cashOut,
    payments: row?.count ?? 0,
  };
};

const requireOpenCashbox = async (tx: Tx, propertyId: string, userId: string) => {
  const open = await currentCashbox(tx, propertyId, userId);
  if (!open) {
    throw new BookingError("cashbox_closed", "Open your cashbox before taking or refunding cash.");
  }
  return open;
};

/* ---------- payments ---------- */

export type NewPayment = {
  propertyId: string;
  bookingId: string;
  method: PaymentMethod;
  amount: number;
  reference?: string | null;
  isDeposit?: boolean;
};

const bumpBooking = async (
  tx: Tx,
  ctx: Ctx,
  propertyId: string,
  bookingId: string,
  topic: string,
) => {
  const [bumped] = await tx
    .update(bookings)
    .set({ version: sql`${bookings.version} + 1`, updatedAt: new Date() })
    .where(eq(bookings.id, bookingId))
    .returning({ version: bookings.version });
  await appendEvent(tx, {
    tenantId: ctx.tenantId,
    propertyId,
    topic,
    entityId: bookingId,
    version: bumped!.version,
    actorUserId: ctx.userId,
  });
  return bumped!.version;
};

/**
 * A payment on a booking's folio with a receipt number. Cash goes into the
 * receiver's open cashbox and is refused without one.
 */
export const recordFolioPayment = async (tx: Tx, input: NewPayment, ctx: Ctx) => {
  if (!Number.isInteger(input.amount) || input.amount <= 0) {
    throw new BookingError(
      "invalid_request",
      "Enter an amount. Refunds are made from the payment.",
    );
  }
  const [booking] = await tx
    .select({ id: bookings.id, status: bookings.status })
    .from(bookings)
    .where(and(eq(bookings.id, input.bookingId), eq(bookings.propertyId, input.propertyId)));
  if (!booking) throw new BookingError("not_found", "Booking not found.");
  const folio = await ensureFolio(tx, ctx, input.propertyId, booking.id);
  if (folio.status === "settled") throw new BookingError("folio_closed", "This folio is settled.");
  const drawer =
    input.method === "cash" ? await requireOpenCashbox(tx, input.propertyId, ctx.userId) : null;
  const receiptNo = await nextDocumentNumber(tx, ctx, input.propertyId, "receipt");
  const [payment] = await tx
    .insert(payments)
    .values({
      tenantId: ctx.tenantId,
      propertyId: input.propertyId,
      bookingId: booking.id,
      folioId: folio.id,
      method: input.method,
      amountPaisa: input.amount,
      reference: input.reference?.trim() || null,
      isDeposit: input.isDeposit ?? booking.status === "confirmed",
      cashboxSessionId: drawer?.id ?? null,
      receiptNo,
      receivedBy: ctx.userId,
    })
    .returning();
  const version = await bumpBooking(tx, ctx, input.propertyId, booking.id, "booking.paid");
  return { ...payment!, version };
};

/** A refund is a negative payment pointing at the original, same method. Cash refunds come out of the drawer. */
export const refundFolioPayment = async (
  tx: Tx,
  input: { propertyId: string; paymentId: string; amount?: number | null; reason: string },
  ctx: Ctx,
) => {
  if (input.reason.trim().length < 3) {
    throw new BookingError("invalid_request", "Say why the money is going back.");
  }
  const [original] = await tx
    .select()
    .from(payments)
    .where(and(eq(payments.id, input.paymentId), eq(payments.propertyId, input.propertyId)))
    .for("update");
  if (!original) throw new BookingError("not_found", "Payment not found.");
  const related = await tx.select().from(payments).where(eq(payments.reversesId, original.id));
  let row;
  try {
    row = refundRow(
      toFolioPayment(original),
      related.map(toFolioPayment),
      input.amount ?? undefined,
    );
  } catch (err) {
    throw new BookingError("not_refundable", (err as Error).message);
  }
  const drawer =
    original.method === "cash" ? await requireOpenCashbox(tx, input.propertyId, ctx.userId) : null;
  const receiptNo = await nextDocumentNumber(tx, ctx, input.propertyId, "receipt");
  const [refund] = await tx
    .insert(payments)
    .values({
      tenantId: ctx.tenantId,
      propertyId: input.propertyId,
      bookingId: original.bookingId,
      folioId: original.folioId,
      method: row.method,
      amountPaisa: row.amount,
      reference: original.reference,
      reversesId: original.id,
      reason: input.reason.trim(),
      cashboxSessionId: drawer?.id ?? null,
      receiptNo,
      receivedBy: ctx.userId,
    })
    .returning();
  if (original.bookingId) {
    await bumpBooking(tx, ctx, input.propertyId, original.bookingId, "booking.refunded");
  }
  return refund!;
};

/* ---------- folio charges ---------- */

export const addFolioCharge = async (
  tx: Tx,
  input: {
    propertyId: string;
    bookingId: string;
    kind: Extract<FolioLineKind, "extra" | "adjustment">;
    description: string;
    amount: number;
    serviceCharge?: boolean;
    vat?: boolean;
  },
  ctx: Ctx,
) => {
  if (!Number.isInteger(input.amount) || input.amount === 0) {
    throw new BookingError("invalid_request", "Enter an amount.");
  }
  const settings = await loadBillingSettings(tx, input.propertyId);
  const folio = await ensureFolio(tx, ctx, input.propertyId, input.bookingId);
  if (folio.status !== "open") throw new BookingError("folio_closed", "This folio is closed.");
  const flags = DEFAULT_TAX_FLAGS[input.kind];
  try {
    const [line] = await postCharges(
      tx,
      ctx,
      folio,
      [
        {
          kind: input.kind,
          description: input.description.trim(),
          amount: input.amount,
          serviceCharge: input.serviceCharge ?? flags.serviceCharge,
          vat: input.vat ?? flags.vat,
        },
      ],
      settings.rates,
    );
    await bumpBooking(tx, ctx, input.propertyId, input.bookingId, "booking.charged");
    return line!;
  } catch (err) {
    if (err instanceof BookingError) throw err;
    if (err instanceof Error && !("code" in err))
      throw new BookingError("invalid_request", err.message);
    throw err;
  }
};

/** Reverses one folio line: a new negative line with the same frozen tax. */
export const reverseFolioLine = async (
  tx: Tx,
  input: { propertyId: string; bookingId: string; lineId: string; reason: string },
  ctx: Ctx,
) => {
  if (input.reason.trim().length < 3) throw new BookingError("invalid_request", "Give a reason.");
  const [folio] = await tx
    .select()
    .from(folios)
    .where(and(eq(folios.bookingId, input.bookingId), eq(folios.propertyId, input.propertyId)))
    .for("update");
  if (!folio) throw new BookingError("not_found", "Folio not found.");
  if (folio.status !== "open") throw new BookingError("folio_closed", "This folio is closed.");
  const rows = await tx.select().from(folioLines).where(eq(folioLines.folioId, folio.id));
  const target = rows.find((r) => r.id === input.lineId);
  if (!target) throw new BookingError("not_found", "Line not found.");
  let reversal;
  try {
    reversal = reverseLine(toFolioLine(target), rows.map(toFolioLine));
  } catch (err) {
    throw new BookingError("already_reversed", (err as Error).message);
  }
  const [row] = await tx
    .insert(folioLines)
    .values({
      tenantId: ctx.tenantId,
      propertyId: input.propertyId,
      folioId: folio.id,
      kind: reversal.kind,
      description: reversal.description,
      serviceDate: reversal.serviceDate,
      bookingRoomId: target.bookingRoomId,
      amountPaisa: reversal.amount,
      serviceChargePaisa: reversal.serviceCharge,
      vatPaisa: reversal.vat,
      totalPaisa: reversal.total,
      reversesId: target.id,
      reason: input.reason.trim(),
      postedBy: ctx.userId,
    })
    .returning();
  await bumpBooking(tx, ctx, input.propertyId, input.bookingId, "booking.charged");
  return row!;
};

/** The folio panel: lines (with who reversed what), payments and totals. */
export const getFolio = async (tx: Tx, propertyId: string, bookingId: string) => {
  const settings = await loadBillingSettings(tx, propertyId);
  const [booking] = await tx
    .select({ id: bookings.id })
    .from(bookings)
    .where(and(eq(bookings.id, bookingId), eq(bookings.propertyId, propertyId)));
  if (!booking) throw new BookingError("not_found", "Booking not found.");
  const f = await readFolio(tx, bookingId, settings.roundingUnit);
  const reversedIds = new Set(f.lineRows.map((r) => r.reversesId).filter(Boolean));
  const refundedBy = (id: string) =>
    f.paymentRows.filter((p) => p.reversesId === id).reduce((s, p) => s - p.amountPaisa, 0);
  return {
    folioId: f.folio?.id ?? null,
    status: f.folio?.status ?? "open",
    billTo: f.folio?.billToCompany
      ? { name: f.folio.companyName!, address: f.folio.companyAddress, taxId: f.folio.companyTaxId }
      : null,
    rates: settings.rates,
    policy: settings.policy,
    roundingUnit: settings.roundingUnit,
    lines: f.lineRows.map((r) => ({
      id: r.id,
      kind: r.kind,
      description: r.description,
      serviceDate: r.serviceDate,
      amount: r.amountPaisa,
      serviceCharge: r.serviceChargePaisa,
      vat: r.vatPaisa,
      total: r.totalPaisa,
      reversesId: r.reversesId,
      reversed: reversedIds.has(r.id),
      reason: r.reason,
      postedAt: r.postedAt.toISOString(),
    })),
    payments: f.paymentRows.map((p) => ({
      id: p.id,
      method: p.method,
      amount: p.amountPaisa,
      reference: p.reference,
      receiptNo: p.receiptNo,
      reversesId: p.reversesId,
      refundable: p.reversesId || p.amountPaisa <= 0 ? 0 : p.amountPaisa - refundedBy(p.id),
      isDeposit: p.isDeposit,
      receivedAt: p.receivedAt.toISOString(),
    })),
    totals: f.totals,
  };
};

/* ---------- payments page ---------- */

export type PaymentListFilter = {
  from?: string | null;
  to?: string | null;
  methods?: PaymentMethod[];
  kind?: "payment" | "refund" | null;
  q?: string | null;
  limit?: number;
  offset?: number;
};

export const listPayments = async (tx: Tx, propertyId: string, filter: PaymentListFilter) => {
  const conds: SQL[] = [eq(payments.propertyId, propertyId)];
  if (filter.from) conds.push(gte(payments.receivedAt, new Date(`${filter.from}T00:00:00+06:00`)));
  if (filter.to) conds.push(lt(payments.receivedAt, new Date(`${filter.to}T00:00:00+06:00`)));
  if (filter.methods?.length) conds.push(inArray(payments.method, filter.methods));
  if (filter.kind === "refund") conds.push(lt(payments.amountPaisa, 0));
  if (filter.kind === "payment") conds.push(gte(payments.amountPaisa, 0));
  if (filter.q?.trim()) {
    const q = `%${filter.q.trim()}%`;
    conds.push(
      or(
        ilike(bookings.code, q),
        ilike(guests.fullName, q),
        ilike(payments.receiptNo, q),
        ilike(payments.reference, q),
      )!,
    );
  }
  const where = and(...conds);
  const rows = await tx
    .select({
      payment: payments,
      bookingCode: bookings.code,
      guestName: guests.fullName,
      receivedByName: sql<
        string | null
      >`(select u.name from "user" u where u.id = ${payments.receivedBy})`,
    })
    .from(payments)
    .leftJoin(bookings, eq(bookings.id, payments.bookingId))
    .leftJoin(guests, eq(guests.id, bookings.guestId))
    .where(where)
    .orderBy(desc(payments.receivedAt), desc(payments.id))
    .limit(Math.min(filter.limit ?? 50, 200))
    .offset(filter.offset ?? 0);
  const [agg] = await tx
    .select({
      count: sql<number>`count(*)::int`,
      received: sql<number>`coalesce(sum(${payments.amountPaisa}) filter (where ${payments.amountPaisa} > 0), 0)::bigint`,
      refunded: sql<number>`coalesce(-sum(${payments.amountPaisa}) filter (where ${payments.amountPaisa} < 0), 0)::bigint`,
    })
    .from(payments)
    .leftJoin(bookings, eq(bookings.id, payments.bookingId))
    .leftJoin(guests, eq(guests.id, bookings.guestId))
    .where(where);
  const refundedIds = new Set(
    (
      await tx
        .select({ id: payments.reversesId })
        .from(payments)
        .where(and(eq(payments.propertyId, propertyId), isNotNull(payments.reversesId)))
    ).map((r) => r.id),
  );
  return {
    total: agg?.count ?? 0,
    received: Number(agg?.received ?? 0),
    refunded: Number(agg?.refunded ?? 0),
    rows: rows.map((r) => ({
      id: r.payment.id,
      receiptNo: r.payment.receiptNo,
      bookingId: r.payment.bookingId,
      bookingCode: r.bookingCode,
      guestName: r.guestName,
      method: r.payment.method,
      amount: r.payment.amountPaisa,
      reference: r.payment.reference,
      reversesId: r.payment.reversesId,
      hasRefunds: refundedIds.has(r.payment.id),
      reason: r.payment.reason,
      isDeposit: r.payment.isDeposit,
      receivedBy: r.receivedByName,
      receivedAt: r.payment.receivedAt.toISOString(),
    })),
  };
};

/** Booking balances still owed: open folios with a positive balance, and company bills. */
export const listDue = async (tx: Tx, propertyId: string) => {
  const settings = await loadBillingSettings(tx, propertyId);
  const candidates = await tx
    .select({
      id: bookings.id,
      code: bookings.code,
      status: bookings.status,
      guestName: guests.fullName,
      checkOut: bookings.checkOut,
    })
    .from(bookings)
    .innerJoin(guests, eq(guests.id, bookings.guestId))
    .where(
      and(
        eq(bookings.propertyId, propertyId),
        inArray(bookings.status, ["checked_in", "checked_out"]),
      ),
    )
    .orderBy(bookings.checkOut)
    .limit(500);
  const out = [];
  for (const b of candidates) {
    const f = await readFolio(tx, b.id, settings.roundingUnit);
    if (f.totals.balance > 0) {
      out.push({
        ...b,
        balance: f.totals.balance,
        total: f.totals.total,
        billTo: f.folio?.companyName ?? null,
      });
    }
  }
  return out;
};

/** One payment or refund as a receipt. */
export const getReceipt = async (tx: Tx, propertyId: string, paymentId: string) => {
  const [row] = await tx
    .select({
      payment: payments,
      bookingCode: bookings.code,
      guestName: guests.fullName,
      guestPhone: guests.phone,
      guestEmail: guests.email,
      receivedByName: sql<
        string | null
      >`(select u.name from "user" u where u.id = ${payments.receivedBy})`,
    })
    .from(payments)
    .leftJoin(bookings, eq(bookings.id, payments.bookingId))
    .leftJoin(guests, eq(guests.id, bookings.guestId))
    .where(and(eq(payments.id, paymentId), eq(payments.propertyId, propertyId)));
  if (!row) throw new BookingError("not_found", "Payment not found.");
  const settings = await loadBillingSettings(tx, propertyId);
  const balance = row.payment.bookingId
    ? (await readFolio(tx, row.payment.bookingId, settings.roundingUnit)).totals.balance
    : null;
  return {
    property: settings.property,
    id: row.payment.id,
    receiptNo: row.payment.receiptNo,
    refund: row.payment.amountPaisa < 0,
    method: row.payment.method,
    amount: row.payment.amountPaisa,
    reference: row.payment.reference,
    reason: row.payment.reason,
    bookingId: row.payment.bookingId,
    bookingCode: row.bookingCode,
    guest: { fullName: row.guestName, phone: row.guestPhone, email: row.guestEmail },
    receivedBy: row.receivedByName,
    receivedAt: row.payment.receivedAt.toISOString(),
    balanceAfter: balance,
  };
};
