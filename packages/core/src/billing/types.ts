import type { PlanCode } from "../entitlements";

/** What a plan is billed per: rooms for stays, outlets for a restaurant-only POS. */
export const BILLING_UNITS = ["room", "outlet"] as const;
export type BillingUnit = (typeof BILLING_UNITS)[number];

/** Billing terms in months. Longer terms earn the plan's term discount. */
export const TERM_MONTHS = [1, 6, 12] as const;
export type TermMonths = (typeof TERM_MONTHS)[number];

export const isTermMonths = (n: number): n is TermMonths =>
  (TERM_MONTHS as readonly number[]).includes(n);

/**
 * A plan's price row (the `plans` table). Money is integer paisa, rates are
 * basis points. `pricePerUnitMonthPaisa` null means "quote only" (Custom).
 */
export type PlanPrice = {
  code: PlanCode;
  unit: BillingUnit;
  pricePerUnitMonthPaisa: number | null;
  /** Introductory per-unit price while `launchEndsOn` has not passed. */
  launchPricePerUnitMonthPaisa: number | null;
  /** Last day (YYYY-MM-DD, inclusive) the launch prices apply. Null = no launch offer. */
  launchEndsOn: string | null;
  activationFeePaisa: number;
  launchActivationFeePaisa: number | null;
  /** Commission on bookings taken through Resovia online channels. */
  bookingCommissionBps: number;
  /** Bills at least this many units. */
  minUnits: number;
  /** Null = no upper limit. */
  maxUnits: number | null;
  discount6mBps: number;
  discount12mBps: number;
  isPublic: boolean;
};

export class BillingRuleError extends Error {
  readonly code: string;
  readonly details?: unknown;
  constructor(code: string, message: string, details?: unknown) {
    super(message);
    this.name = "BillingRuleError";
    this.code = code;
    this.details = details;
  }
}
