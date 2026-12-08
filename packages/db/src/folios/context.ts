import {
  priceCharge,
  summarizeFolio,
  type ChargeInput,
  type FolioLine,
  type FolioPayment,
  type StayPolicy,
  type TaxRates,
} from "@resovia/core/folio";
import { and, asc, eq, sql } from "drizzle-orm";
import type { Tx } from "../client";
import { BookingError } from "../bookings/errors";
import { bookings, payments } from "../schema/bookings";
import { documentCounters, folioLines, folios } from "../schema/folios";
import { properties } from "../schema/tenancy";

export type Ctx = { tenantId: string; userId: string; now?: Date };

export type BillingSettings = {
  timeZone: string;
  rates: TaxRates;
  policy: StayPolicy;
  roundingUnit: number;
  property: {
    name: string;
    address: string | null;
    city: string | null;
    phone: string | null;
    email: string | null;
    vatRegistrationNo: string | null;
  };
};

export const loadBillingSettings = async (tx: Tx, propertyId: string): Promise<BillingSettings> => {
  const [p] = await tx.select().from(properties).where(eq(properties.id, propertyId));
  if (!p) throw new BookingError("not_found", "Property not found.");
  const fee = (mode: "flat" | "percent_of_night", value: number) =>
    mode === "flat" ? { mode, amount: value } : { mode, bps: value };
  return {
    timeZone: p.timezone,
    rates: { serviceChargeBps: p.serviceChargeBps, vatBps: p.vatBps },
    policy: {
      checkInTime: p.checkInTime,
      checkOutTime: p.checkOutTime,
      earlyCheckInFee: fee(p.earlyCheckInFeeMode, p.earlyCheckInFeeValue),
      lateCheckOutFee: fee(p.lateCheckOutFeeMode, p.lateCheckOutFeeValue),
    },
    roundingUnit: p.invoiceRoundingPaisa,
    property: {
      name: p.name,
      address: p.address,
      city: p.city,
      phone: p.phone,
      email: p.email,
      vatRegistrationNo: p.vatRegistrationNo,
    },
  };
};

/** Next INV-000001 / RC-000001 for the property, serialised by the counter row lock. */
export const nextDocumentNumber = async (
  tx: Tx,
  ctx: Ctx,
  propertyId: string,
  kind: "invoice" | "receipt",
): Promise<string> => {
  const [row] = await tx
    .insert(documentCounters)
    .values({ tenantId: ctx.tenantId, propertyId, kind, lastValue: 1 })
    .onConflictDoUpdate({
      target: [documentCounters.tenantId, documentCounters.propertyId, documentCounters.kind],
      set: { lastValue: sql`${documentCounters.lastValue} + 1` },
    })
    .returning({ value: documentCounters.lastValue });
  return `${kind === "invoice" ? "INV" : "RC"}-${String(row!.value).padStart(6, "0")}`;
};

/** The booking's folio, created on first use. */
export const ensureFolio = async (
  tx: Tx,
  ctx: Ctx,
  propertyId: string,
  bookingId: string,
): Promise<typeof folios.$inferSelect> => {
  const [existing] = await tx.select().from(folios).where(eq(folios.bookingId, bookingId));
  if (existing) return existing;
  const [booking] = await tx
    .select({ id: bookings.id })
    .from(bookings)
    .where(and(eq(bookings.id, bookingId), eq(bookings.propertyId, propertyId)));
  if (!booking) throw new BookingError("not_found", "Booking not found.");
  const [created] = await tx
    .insert(folios)
    .values({ tenantId: ctx.tenantId, propertyId, bookingId })
    .onConflictDoNothing()
    .returning();
  if (created) return created;
  const [raced] = await tx.select().from(folios).where(eq(folios.bookingId, bookingId));
  return raced!;
};

export const toFolioLine = (row: typeof folioLines.$inferSelect): FolioLine => ({
  id: row.id,
  kind: row.kind,
  description: row.description,
  serviceDate: row.serviceDate,
  amount: row.amountPaisa,
  serviceCharge: row.serviceChargePaisa,
  vat: row.vatPaisa,
  total: row.totalPaisa,
  reversesId: row.reversesId,
});

export const toFolioPayment = (row: typeof payments.$inferSelect): FolioPayment => ({
  id: row.id,
  method: row.method,
  amount: row.amountPaisa,
  reversesId: row.reversesId,
});

/** Lines and payments of a booking's folio, with totals. Payments made before the folio existed (deposits) count too. */
export const readFolio = async (tx: Tx, bookingId: string, roundingUnit: number) => {
  const [folio] = await tx.select().from(folios).where(eq(folios.bookingId, bookingId));
  const lineRows = folio
    ? await tx
        .select()
        .from(folioLines)
        .where(eq(folioLines.folioId, folio.id))
        .orderBy(asc(folioLines.postedAt), asc(folioLines.serviceDate))
    : [];
  const paymentRows = await tx
    .select()
    .from(payments)
    .where(eq(payments.bookingId, bookingId))
    .orderBy(asc(payments.receivedAt));
  const lines = lineRows.map(toFolioLine);
  const ledger = paymentRows.map(toFolioPayment);
  return {
    folio: folio ?? null,
    lineRows,
    paymentRows,
    lines,
    payments: ledger,
    totals: summarizeFolio(lines, ledger, { roundingUnit }),
  };
};

export const postCharges = async (
  tx: Tx,
  ctx: Ctx,
  folio: { id: string; propertyId: string },
  charges: (ChargeInput & { bookingRoomId?: string | null; reason?: string | null })[],
  rates: TaxRates,
) => {
  if (charges.length === 0) return [];
  return tx
    .insert(folioLines)
    .values(
      charges.map((charge) => {
        const priced = priceCharge(charge, rates);
        return {
          tenantId: ctx.tenantId,
          propertyId: folio.propertyId,
          folioId: folio.id,
          kind: priced.kind,
          description: priced.description,
          serviceDate: priced.serviceDate,
          bookingRoomId: charge.bookingRoomId ?? null,
          amountPaisa: priced.amount,
          serviceChargePaisa: priced.serviceCharge,
          vatPaisa: priced.vat,
          totalPaisa: priced.total,
          reason: charge.reason ?? null,
          postedBy: ctx.userId,
        };
      }),
    )
    .returning();
};
