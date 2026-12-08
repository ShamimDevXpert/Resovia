import type { IsoDate } from "../rates/dates";
import type { Paisa, RoomStatus } from "../rates/types";
import type { BookingLine, BookingStatus, PriceMode } from "./types";

/** BK-0001 … BK-9999, then BK-10000. Numbers come from a per-property counter row. */
export const formatBookingCode = (sequence: number): string => {
  if (!Number.isInteger(sequence) || sequence < 1)
    throw new RangeError("sequence must be a positive integer");
  return `BK-${String(sequence).padStart(4, "0")}`;
};

export const parseBookingCode = (code: string): number | null => {
  const match = /^BK-(\d{4,})$/.exec(code.trim().toUpperCase());
  return match ? Number(match[1]) : null;
};

export type Discount = { mode: "amount"; value: Paisa } | { mode: "percent"; value: number };

export type PaymentState = "unpaid" | "deposit_paid" | "partly_paid" | "paid" | "overpaid";

export type BookingTotals = {
  roomTotal: Paisa;
  discount: Paisa;
  total: Paisa;
  paid: Paisa;
  balance: Paisa;
  paymentState: PaymentState;
};

/** Total / Paid / Balance for the booking header. Percent discounts are basis points. */
export const computeTotals = (
  lines: Pick<BookingLine, "nightlyRates">[],
  payments: Paisa[],
  discount: Discount | null = null,
  depositDue: Paisa = 0,
): BookingTotals => {
  const roomTotal = lines.reduce(
    (sum, line) => sum + line.nightlyRates.reduce((a, b) => a + b, 0),
    0,
  );
  const rawDiscount = !discount
    ? 0
    : discount.mode === "amount"
      ? discount.value
      : Math.round((roomTotal * discount.value) / 10_000);
  const discountApplied = Math.min(roomTotal, Math.max(0, rawDiscount));
  const total = roomTotal - discountApplied;
  const paid = payments.reduce((a, b) => a + b, 0);
  const balance = total - paid;

  const paymentState: PaymentState =
    paid <= 0
      ? total === 0
        ? "paid"
        : "unpaid"
      : balance < 0
        ? "overpaid"
        : balance === 0
          ? "paid"
          : depositDue > 0 && paid >= depositDue
            ? "deposit_paid"
            : "partly_paid";

  return { roomTotal, discount: discountApplied, total, paid, balance, paymentState };
};

/** Colour key for a booking chip on the calendar and room board. */
export type ChipTone =
  "booked" | "in_house" | "payment_due" | "needs_cleaning" | "deal_price" | "tentative";

export type ChipInput = {
  status: BookingStatus;
  checkIn: IsoDate;
  checkOut: IsoDate;
  priceMode: PriceMode;
  balance: Paisa;
  roomStatus: RoomStatus | null;
};

/**
 * One tone per chip, most urgent first:
 * needs cleaning (arriving today into a dirty room) → payment due (in house or
 * arrived with a balance) → in house → deal price → tentative → booked.
 */
export const chipTone = (chip: ChipInput, today: IsoDate): ChipTone => {
  if (
    chip.status !== "checked_in" &&
    chip.checkIn === today &&
    chip.roomStatus === "vacant_dirty"
  ) {
    return "needs_cleaning";
  }
  if (chip.balance > 0 && (chip.status === "checked_in" || chip.checkIn <= today))
    return "payment_due";
  if (chip.status === "checked_in") return "in_house";
  if (chip.priceMode === "deal") return "deal_price";
  if (chip.status === "tentative") return "tentative";
  return "booked";
};

/** Days shown by the calendar: 7, 14 or 30 nights starting at `start`. */
export const CALENDAR_SPANS = [7, 14, 30] as const;
export type CalendarSpan = (typeof CALENDAR_SPANS)[number];
