import type { Paisa } from "../rates/types";
import {
  ROOM_BILL_KINDS,
  type ChargeInput,
  type FolioLine,
  type FolioLineKind,
  type FolioPayment,
  type FolioTotals,
  type TaxFlags,
  type TaxRates,
} from "./types";

/**
 * Folio math. Rules (from the founder's brief; docs/PLAN.md §9 is still a stub):
 *
 * 1. Service charge is computed on the line's net amount.
 * 2. VAT is computed on net amount + service charge.
 * 3. Each tax is rounded to whole paisa on each line (half away from zero, so a
 *    reversal is the exact negative of the line it cancels).
 * 4. The grand total is rounded to the property's rounding unit (default ৳1)
 *    and the difference is shown as a separate rounding line.
 * 5. Payments are a ledger: refunds are negative rows. Balance = total - paid.
 */

/** Integer division of a * bps by 10 000, rounded half away from zero. Exact for any safe integer input. */
export const roundBps = (amount: Paisa, bps: number): Paisa => {
  if (!Number.isInteger(amount) || !Number.isInteger(bps)) {
    throw new Error("roundBps: amount and bps must be integers");
  }
  if (amount === 0 || bps === 0) return 0;
  const product = BigInt(amount) * BigInt(bps);
  const negative = product < 0n;
  const abs = negative ? -product : product;
  const rounded = (abs + 5_000n) / 10_000n;
  return Number(negative ? -rounded : rounded);
};

/** Round to the nearest multiple of `unit`, half away from zero. unit <= 1 means no rounding. */
export const roundToUnit = (amount: Paisa, unit: number): Paisa => {
  if (unit <= 1) return amount;
  const negative = amount < 0;
  const abs = Math.abs(amount);
  const rounded = Math.floor((abs + Math.floor(unit / 2)) / unit) * unit;
  // Exact halves round away from zero; odd units have no exact half.
  return negative ? -rounded : rounded;
};

/** Default tax flags per kind. Every kind is taxable unless the property says otherwise. */
export const DEFAULT_TAX_FLAGS: Record<FolioLineKind, TaxFlags> = {
  room: { serviceCharge: true, vat: true },
  early_check_in: { serviceCharge: true, vat: true },
  late_check_out: { serviceCharge: true, vat: true },
  discount: { serviceCharge: true, vat: true },
  extra: { serviceCharge: true, vat: true },
  adjustment: { serviceCharge: false, vat: false },
};

export const validateTaxRates = (rates: TaxRates): void => {
  for (const [name, bps] of Object.entries(rates)) {
    if (!Number.isInteger(bps) || bps < 0 || bps > 10_000) {
      throw new Error(`${name} must be a whole number of basis points between 0 and 10000`);
    }
  }
};

/** Service charge, then VAT on (net + service charge), each rounded on the line. */
export const computeLineTax = (
  amount: Paisa,
  flags: TaxFlags,
  rates: TaxRates,
): { serviceCharge: Paisa; vat: Paisa; total: Paisa } => {
  if (!Number.isInteger(amount)) throw new Error("amount must be whole paisa");
  validateTaxRates(rates);
  const serviceCharge = flags.serviceCharge ? roundBps(amount, rates.serviceChargeBps) : 0;
  const vat = flags.vat ? roundBps(amount + serviceCharge, rates.vatBps) : 0;
  return { serviceCharge, vat, total: amount + serviceCharge + vat };
};

/** Turns a charge into the values stored on a folio line (id assigned by the caller). */
export const priceCharge = (
  charge: ChargeInput,
  rates: TaxRates,
): Omit<FolioLine, "id" | "reversesId"> => {
  if (charge.kind === "discount" && charge.amount > 0) {
    throw new Error("A discount line must be zero or negative");
  }
  if (charge.kind !== "discount" && charge.kind !== "adjustment" && charge.amount < 0) {
    throw new Error("Only discounts and adjustments can be negative; use a reversal instead");
  }
  const tax = computeLineTax(charge.amount, charge, rates);
  return {
    kind: charge.kind,
    description: charge.description,
    serviceDate: charge.serviceDate ?? null,
    amount: charge.amount,
    serviceCharge: tax.serviceCharge,
    vat: tax.vat,
    total: tax.total,
  };
};

/**
 * The reversal of a posted line: every amount negated, tax copied rather than
 * recomputed, so original + reversal is exactly zero even if rates changed.
 */
export const reverseLine = (
  line: FolioLine,
  existing: readonly FolioLine[],
): Omit<FolioLine, "id"> => {
  if (line.reversesId) throw new Error("A reversal cannot be reversed; post a new charge instead");
  if (existing.some((other) => other.reversesId === line.id)) {
    throw new Error("This line has already been reversed");
  }
  return {
    kind: line.kind,
    description: `Reversal: ${line.description}`,
    serviceDate: line.serviceDate,
    amount: -line.amount,
    serviceCharge: -line.serviceCharge,
    vat: -line.vat,
    total: -line.total,
    reversesId: line.id,
  };
};

/** How much of a payment is still refundable after earlier refunds against it. */
export const refundableAmount = (
  payment: FolioPayment,
  payments: readonly FolioPayment[],
): Paisa => {
  if (payment.reversesId || payment.amount <= 0) return 0;
  const refunded = payments
    .filter((p) => p.reversesId === payment.id)
    .reduce((sum, p) => sum - p.amount, 0);
  return Math.max(0, payment.amount - refunded);
};

/** The refund row for a payment: negative, same method, pointing at the original. */
export const refundPayment = (
  payment: FolioPayment,
  payments: readonly FolioPayment[],
  amount: Paisa = refundableAmount(payment, payments),
): Omit<FolioPayment, "id"> => {
  if (payment.reversesId || payment.amount <= 0) throw new Error("Only a payment can be refunded");
  if (!Number.isInteger(amount) || amount <= 0) throw new Error("Enter a refund amount");
  const left = refundableAmount(payment, payments);
  if (amount > left) throw new Error(`At most ${left} paisa can be refunded on this payment`);
  return { method: payment.method, amount: -amount, reversesId: payment.id };
};

const sum = (values: Paisa[]): Paisa => values.reduce((total, value) => total + value, 0);

export const summarizeFolio = (
  lines: readonly FolioLine[],
  payments: readonly FolioPayment[],
  options: { roundingUnit: number },
): FolioTotals => {
  const subtotal = sum(lines.map((l) => l.amount));
  const serviceCharge = sum(lines.map((l) => l.serviceCharge));
  const vat = sum(lines.map((l) => l.vat));
  const gross = subtotal + serviceCharge + vat;
  const total = roundToUnit(gross, options.roundingUnit);
  const roomBill = sum(lines.filter((l) => ROOM_BILL_KINDS.has(l.kind)).map((l) => l.total));
  const paid = sum(payments.map((p) => p.amount));
  return {
    subtotal,
    serviceCharge,
    vat,
    gross,
    rounding: total - gross,
    total,
    roomBill,
    extras: gross - roomBill,
    paid,
    balance: total - paid,
  };
};

/** Lines with their reversals removed, for a clean invoice. Both halves of a reversed pair drop out. */
export const effectiveLines = (lines: readonly FolioLine[]): FolioLine[] => {
  const reversed = new Set(lines.filter((l) => l.reversesId).map((l) => l.reversesId));
  return lines.filter((l) => !l.reversesId && !reversed.has(l.id));
};
