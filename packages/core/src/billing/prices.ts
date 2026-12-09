import type { PlanCode } from "../entitlements";
import type { PlanPrice } from "./types";

/**
 * PLACEHOLDER PRICES. The founder has not set real prices yet. Migration 0010
 * seeds these into the `plans` table only where a plan still has no price, and
 * platform admins edit them on Admin → Plans. Nothing reads this list at
 * runtime except tests and the seed: the `plans` table is the source of truth.
 */
export const PLACEHOLDER_PLAN_PRICES: Record<PlanCode, PlanPrice> = {
  starter: {
    code: "starter",
    unit: "room",
    pricePerUnitMonthPaisa: 40_00,
    launchPricePerUnitMonthPaisa: 30_00,
    launchEndsOn: "2027-06-30",
    activationFeePaisa: 2_000_00,
    launchActivationFeePaisa: 1_000_00,
    bookingCommissionBps: 200,
    minUnits: 1,
    maxUnits: 30,
    discount6mBps: 1000,
    discount12mBps: 2500,
    isPublic: true,
  },
  business: {
    code: "business",
    unit: "room",
    pricePerUnitMonthPaisa: 95_00,
    launchPricePerUnitMonthPaisa: 75_00,
    launchEndsOn: "2027-06-30",
    activationFeePaisa: 6_000_00,
    launchActivationFeePaisa: 3_500_00,
    bookingCommissionBps: 150,
    minUnits: 5,
    maxUnits: 200,
    discount6mBps: 1000,
    discount12mBps: 2500,
    isPublic: true,
  },
  ultra: {
    code: "ultra",
    unit: "room",
    pricePerUnitMonthPaisa: 160_00,
    launchPricePerUnitMonthPaisa: 130_00,
    launchEndsOn: "2027-06-30",
    activationFeePaisa: 15_000_00,
    launchActivationFeePaisa: 9_000_00,
    bookingCommissionBps: 100,
    minUnits: 10,
    maxUnits: null,
    discount6mBps: 1000,
    discount12mBps: 2500,
    isPublic: true,
  },
  custom: {
    code: "custom",
    unit: "room",
    pricePerUnitMonthPaisa: null,
    launchPricePerUnitMonthPaisa: null,
    launchEndsOn: null,
    activationFeePaisa: 0,
    launchActivationFeePaisa: null,
    bookingCommissionBps: 0,
    minUnits: 1,
    maxUnits: null,
    discount6mBps: 1000,
    discount12mBps: 2500,
    isPublic: true,
  },
  pos: {
    code: "pos",
    unit: "outlet",
    pricePerUnitMonthPaisa: 1_500_00,
    launchPricePerUnitMonthPaisa: 1_200_00,
    launchEndsOn: "2027-06-30",
    activationFeePaisa: 3_000_00,
    launchActivationFeePaisa: 2_000_00,
    bookingCommissionBps: 0,
    minUnits: 1,
    maxUnits: 10,
    discount6mBps: 1000,
    discount12mBps: 2500,
    isPublic: true,
  },
};

/** Days after a bill falls due before the business becomes read-only. */
export const GRACE_DAYS = 7;
/** A renewal invoice is issued this many days before the period ends. */
export const RENEWAL_NOTICE_DAYS = 7;
/** VAT added to Resovia's own invoices, in basis points. Placeholder: 0 until the founder confirms. */
export const PLATFORM_VAT_BPS = 0;
/** SSLCommerz accepts 10.00 to 500,000.00 BDT per transaction. */
export const GATEWAY_MIN_PAISA = 10_00;
export const GATEWAY_MAX_PAISA = 500_000_00;
