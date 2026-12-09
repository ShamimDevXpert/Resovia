import { addMonthsUtc } from "./dates";
import { BillingRuleError, type PlanPrice, type TermMonths } from "./types";

/** Round half up to whole paisa: amount × (1 − bps). Integer maths only. */
export const lessBps = (paisa: number, bps: number): number =>
  paisa - Math.round((paisa * bps) / 10_000);

export const launchActive = (plan: Pick<PlanPrice, "launchEndsOn">, today: string): boolean =>
  plan.launchEndsOn !== null && today <= plan.launchEndsOn;

/** Per-unit monthly price today: the launch price while the offer runs. */
export function unitPrice(plan: PlanPrice, today: string): number | null {
  if (plan.pricePerUnitMonthPaisa === null) return null;
  if (launchActive(plan, today) && plan.launchPricePerUnitMonthPaisa !== null) {
    return Math.min(plan.launchPricePerUnitMonthPaisa, plan.pricePerUnitMonthPaisa);
  }
  return plan.pricePerUnitMonthPaisa;
}

export function activationFee(plan: PlanPrice, today: string): number {
  if (launchActive(plan, today) && plan.launchActivationFeePaisa !== null) {
    return Math.min(plan.launchActivationFeePaisa, plan.activationFeePaisa);
  }
  return plan.activationFeePaisa;
}

export function termDiscountBps(plan: PlanPrice, term: TermMonths): number {
  if (term === 12) return plan.discount12mBps;
  if (term === 6) return plan.discount6mBps;
  return 0;
}

/** Units actually billed: at least the plan minimum; above the maximum is refused. */
export function billedUnits(plan: PlanPrice, units: number): number {
  if (!Number.isInteger(units) || units < 1) {
    throw new BillingRuleError("bad_units", "Choose at least one.");
  }
  if (plan.maxUnits !== null && units > plan.maxUnits) {
    throw new BillingRuleError("too_many_units", "This plan does not go that high.", {
      max: plan.maxUnits,
    });
  }
  return Math.max(units, plan.minUnits);
}

export type Quote = {
  planCode: PlanPrice["code"];
  unit: PlanPrice["unit"];
  /** Units entered and units billed (minimum applied). */
  units: number;
  billedUnits: number;
  termMonths: TermMonths;
  /** Price per unit per month used, and the list price it compares to. */
  unitPricePaisa: number;
  listUnitPricePaisa: number;
  monthlyPaisa: number;
  discountBps: number;
  /** Subscription for the whole term, before and after the term discount. */
  termGrossPaisa: number;
  termDiscountPaisa: number;
  subscriptionPaisa: number;
  activationPaisa: number;
  listActivationPaisa: number;
  /** First invoice: activation (when charged) plus the first term. */
  firstBillPaisa: number;
  /** Every renewal after that, per term. */
  renewalPaisa: number;
  /** Renewal spread over the months of the term. */
  effectiveMonthlyPaisa: number;
  bookingCommissionBps: number;
};

/**
 * Price a plan for a number of rooms (or outlets) and a term.
 * `unitPriceOverridePaisa` keeps a locked-in price (a launch price stays for
 * renewals while the plan is unchanged).
 */
export function quote(
  plan: PlanPrice,
  input: {
    units: number;
    termMonths: TermMonths;
    today: string;
    includeActivation?: boolean;
    unitPriceOverridePaisa?: number | null;
  },
): Quote {
  const list = plan.pricePerUnitMonthPaisa;
  const current = input.unitPriceOverridePaisa ?? unitPrice(plan, input.today);
  if (list === null || current === null) {
    throw new BillingRuleError("quote_only", "This plan is priced on request.");
  }
  const units = billedUnits(plan, input.units);
  const monthly = current * units;
  const termGross = monthly * input.termMonths;
  const discountBps = termDiscountBps(plan, input.termMonths);
  const subscription = lessBps(termGross, discountBps);
  const activation = input.includeActivation === false ? 0 : activationFee(plan, input.today);
  return {
    planCode: plan.code,
    unit: plan.unit,
    units: input.units,
    billedUnits: units,
    termMonths: input.termMonths,
    unitPricePaisa: current,
    listUnitPricePaisa: list,
    monthlyPaisa: monthly,
    discountBps,
    termGrossPaisa: termGross,
    termDiscountPaisa: termGross - subscription,
    subscriptionPaisa: subscription,
    activationPaisa: activation,
    listActivationPaisa: plan.activationFeePaisa,
    firstBillPaisa: subscription + activation,
    renewalPaisa: subscription,
    effectiveMonthlyPaisa: Math.round(subscription / input.termMonths),
    bookingCommissionBps: plan.bookingCommissionBps,
  };
}

/** Commission on a month of online bookings (paisa). */
export const bookingCommission = (bookingsPaisa: number, bps: number): number =>
  Math.round((bookingsPaisa * bps) / 10_000);

/** End of a term that starts at `start`. */
export const termEnd = (start: Date, term: TermMonths): Date => addMonthsUtc(start, term);
