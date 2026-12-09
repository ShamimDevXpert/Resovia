import type { IsoDate } from "../rates/dates";
import type { Paisa } from "../rates/types";

/**
 * What a folio line is for. Room nights, the early check-in and late check-out
 * fees and the booking discount make up the room bill; extras and manual
 * adjustments are shown separately.
 */
export type FolioLineKind =
  "room" | "early_check_in" | "late_check_out" | "discount" | "extra" | "adjustment";

export const FOLIO_LINE_KINDS: readonly FolioLineKind[] = [
  "room",
  "early_check_in",
  "late_check_out",
  "discount",
  "extra",
  "adjustment",
];

export const ROOM_BILL_KINDS: ReadonlySet<FolioLineKind> = new Set([
  "room",
  "early_check_in",
  "late_check_out",
  "discount",
]);

export type PaymentMethod =
  | "cash"
  | "card"
  | "bkash"
  | "nagad"
  | "rocket"
  | "bank"
  | "other"
  /** Paid by the guest through the marketplace gateway (0015). */
  | "online";

/** Methods offered at the desk. `rocket` and `other` stay valid for older rows. */
export const DESK_PAYMENT_METHODS: readonly PaymentMethod[] = [
  "cash",
  "card",
  "bkash",
  "nagad",
  "bank",
];

/** Property tax settings, in basis points (15% = 1500). */
export type TaxRates = {
  serviceChargeBps: number;
  vatBps: number;
};

export type TaxFlags = {
  serviceCharge: boolean;
  vat: boolean;
};

/** A charge before it is posted: net amount plus whether each tax applies. */
export type ChargeInput = TaxFlags & {
  kind: FolioLineKind;
  description: string;
  /** Net amount in paisa (negative for a discount). */
  amount: Paisa;
  /** Night the charge belongs to, for room lines. */
  serviceDate?: IsoDate | null;
};

/**
 * A posted folio line. Tax is computed and frozen when the line is posted, so a
 * later change to the property's rates never rewrites an old bill.
 */
export type FolioLine = {
  id: string;
  kind: FolioLineKind;
  description: string;
  serviceDate: IsoDate | null;
  amount: Paisa;
  serviceCharge: Paisa;
  vat: Paisa;
  /** amount + serviceCharge + vat. */
  total: Paisa;
  /** Set on a reversal: the line it cancels. */
  reversesId: string | null;
};

/** A payment row. Refunds are negative and point at the payment they reverse. */
export type FolioPayment = {
  id: string;
  method: PaymentMethod;
  amount: Paisa;
  reversesId: string | null;
};

export type FolioTotals = {
  /** Sum of net amounts. */
  subtotal: Paisa;
  serviceCharge: Paisa;
  vat: Paisa;
  /** subtotal + serviceCharge + vat, before the rounding line. */
  gross: Paisa;
  /** The rounding line: grand total minus gross. */
  rounding: Paisa;
  /** What the guest owes in all. */
  total: Paisa;
  /** Room nights, fees and discount, tax included. */
  roomBill: Paisa;
  /** Extras and adjustments, tax included. */
  extras: Paisa;
  /** Payments less refunds. */
  paid: Paisa;
  /** total - paid. Negative means the guest is owed a refund. */
  balance: Paisa;
};
