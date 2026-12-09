import { describe, expect, it } from "vitest";
import { PLAN_FEATURES } from "../entitlements";
import {
  BillingRuleError,
  PLACEHOLDER_PLAN_PRICES as P,
  addMonthsUtc,
  billingStatus,
  billedUnits,
  bookingCommission,
  classifyChange,
  comparisonRows,
  isoDay,
  lessBps,
  monthlyRecurring,
  prorate,
  quote,
  summariseMrr,
  unitPrice,
  type PlanPrice,
} from "./index";

const plan = (over: Partial<PlanPrice> = {}): PlanPrice => ({
  code: "business",
  unit: "room",
  pricePerUnitMonthPaisa: 100_00,
  launchPricePerUnitMonthPaisa: 70_00,
  launchEndsOn: "2027-02-11",
  activationFeePaisa: 9_999_00,
  launchActivationFeePaisa: 4_999_00,
  bookingCommissionBps: 100,
  minUnits: 1,
  maxUnits: 100,
  discount6mBps: 1000,
  discount12mBps: 2500,
  isPublic: true,
  ...over,
});
const d = (s: string) => new Date(s);

describe("unit price and launch offer", () => {
  it("uses the launch price through its last day, then the list price", () => {
    expect(unitPrice(plan(), "2027-02-11")).toBe(70_00);
    expect(unitPrice(plan(), "2027-02-12")).toBe(100_00);
    expect(unitPrice(plan({ launchEndsOn: null }), "2026-01-01")).toBe(100_00);
  });
  it("never charges a launch price above the list price", () => {
    expect(unitPrice(plan({ launchPricePerUnitMonthPaisa: 120_00 }), "2026-12-09")).toBe(100_00);
  });
  it("Custom is quote-only", () => {
    expect(unitPrice(P.custom, "2026-12-09")).toBeNull();
    expect(() => quote(P.custom, { units: 10, termMonths: 1, today: "2026-12-09" })).toThrow(
      BillingRuleError,
    );
  });
});

describe("quote", () => {
  it("monthly: rooms × price, activation on the first bill only", () => {
    const q = quote(plan(), { units: 20, termMonths: 1, today: "2026-12-09" });
    expect(q.monthlyPaisa).toBe(1_400_00);
    expect(q.subscriptionPaisa).toBe(1_400_00);
    expect(q.activationPaisa).toBe(4_999_00);
    expect(q.listActivationPaisa).toBe(9_999_00);
    expect(q.firstBillPaisa).toBe(6_399_00);
    expect(q.renewalPaisa).toBe(1_400_00);
    expect(q.effectiveMonthlyPaisa).toBe(1_400_00);
  });
  it("6 months takes 10% off, 12 months 25%", () => {
    const six = quote(plan(), { units: 20, termMonths: 6, today: "2026-12-09" });
    expect(six.termGrossPaisa).toBe(8_400_00);
    expect(six.subscriptionPaisa).toBe(7_560_00);
    expect(six.termDiscountPaisa).toBe(840_00);
    const year = quote(plan(), { units: 20, termMonths: 12, today: "2026-12-09" });
    expect(year.subscriptionPaisa).toBe(12_600_00);
    expect(year.effectiveMonthlyPaisa).toBe(1_050_00);
  });
  it("can leave activation out (already paid)", () => {
    const q = quote(plan(), {
      units: 5,
      termMonths: 1,
      today: "2026-12-09",
      includeActivation: false,
    });
    expect(q.activationPaisa).toBe(0);
    expect(q.firstBillPaisa).toBe(q.subscriptionPaisa);
  });
  it("keeps a locked-in unit price after the launch ends", () => {
    const q = quote(plan(), {
      units: 10,
      termMonths: 1,
      today: "2027-05-01",
      unitPriceOverridePaisa: 70_00,
    });
    expect(q.unitPricePaisa).toBe(70_00);
    expect(q.listUnitPricePaisa).toBe(100_00);
  });
  it("bills the plan minimum and refuses more than the maximum", () => {
    expect(billedUnits(plan({ minUnits: 5 }), 2)).toBe(5);
    expect(() => billedUnits(plan(), 101)).toThrow(/does not go that high/);
    expect(() => billedUnits(plan(), 0)).toThrow(BillingRuleError);
    expect(() => billedUnits(plan(), 1.5)).toThrow(BillingRuleError);
    expect(billedUnits(plan({ maxUnits: null }), 10_000)).toBe(10_000);
  });
  it("rounds discounts half up in integer paisa", () => {
    expect(lessBps(333, 1000)).toBe(300);
    expect(lessBps(335, 1000)).toBe(301);
    expect(Number.isInteger(lessBps(1_234_567, 2500))).toBe(true);
  });
  it("estimates booking commission", () => {
    expect(bookingCommission(100_000_00, 150)).toBe(1_500_00);
  });
  it("prices the placeholder plans without throwing (except Custom)", () => {
    for (const p of Object.values(P)) {
      if (p.code === "custom") continue;
      const q = quote(p, { units: p.minUnits, termMonths: 12, today: "2026-12-09" });
      expect(q.firstBillPaisa).toBeGreaterThan(0);
    }
  });
});

describe("dates", () => {
  it("adds months and clamps the day", () => {
    expect(addMonthsUtc(d("2026-01-31T06:00:00Z"), 1).toISOString()).toBe(
      "2026-02-28T06:00:00.000Z",
    );
    expect(addMonthsUtc(d("2026-12-09T00:00:00Z"), 12).toISOString()).toBe(
      "2027-12-09T00:00:00.000Z",
    );
  });
  it("business day is in Dhaka", () => {
    expect(isoDay(d("2026-12-09T19:00:00Z"))).toBe("2026-12-10");
  });
});

describe("proration", () => {
  const periodStart = d("2026-12-01T00:00:00Z");
  const periodEnd = d("2026-12-31T00:00:00Z");
  it("charges the new plan and credits the old for the days left", () => {
    const p = prorate({
      periodStart,
      periodEnd,
      at: d("2026-12-16T00:00:00Z"),
      oldPeriodPaisa: 3_000_00,
      newPeriodPaisa: 6_000_00,
    });
    expect(p.totalDays).toBe(30);
    expect(p.remainingDays).toBe(15);
    expect(p.creditPaisa).toBe(1_500_00);
    expect(p.chargePaisa).toBe(3_000_00);
    expect(p.netPaisa).toBe(1_500_00);
  });
  it("a part day counts as a full day left", () => {
    const p = prorate({
      periodStart,
      periodEnd,
      at: d("2026-12-30T23:00:00Z"),
      oldPeriodPaisa: 3_000_00,
      newPeriodPaisa: 6_000_00,
    });
    expect(p.remainingDays).toBe(1);
    expect(p.netPaisa).toBe(100_00);
  });
  it("on the first day it is the full difference; after the end nothing", () => {
    const first = prorate({
      periodStart,
      periodEnd,
      at: periodStart,
      oldPeriodPaisa: 100,
      newPeriodPaisa: 400,
    });
    expect(first.netPaisa).toBe(300);
    const after = prorate({
      periodStart,
      periodEnd,
      at: d("2027-01-05T00:00:00Z"),
      oldPeriodPaisa: 100,
      newPeriodPaisa: 400,
    });
    expect(after.netPaisa).toBe(0);
  });
  it("upgrades start now, downgrades at renewal", () => {
    expect(classifyChange({ oldPeriodPaisa: 1, newPeriodPaisa: 2, sameTerms: false })).toBe(
      "upgrade",
    );
    expect(classifyChange({ oldPeriodPaisa: 2, newPeriodPaisa: 1, sameTerms: false })).toBe(
      "downgrade",
    );
    expect(classifyChange({ oldPeriodPaisa: 2, newPeriodPaisa: 2, sameTerms: true })).toBe("same");
  });
});

describe("billing status: 7-day grace, then read-only", () => {
  const base = { trialEndsAt: null, currentPeriodEnd: null, oldestOpenDueAt: null };
  it("a trial before its end is fine", () => {
    const s = billingStatus({
      ...base,
      status: "trial",
      trialEndsAt: d("2026-12-20T00:00:00Z"),
      now: d("2026-12-09T00:00:00Z"),
    });
    expect(s).toMatchObject({ state: "trial", readOnly: false, dueSince: null });
  });
  it("a lapsed trial gets 7 days of grace, then goes read-only", () => {
    const trialEndsAt = d("2026-12-01T00:00:00Z");
    const grace = billingStatus({
      ...base,
      status: "trial",
      trialEndsAt,
      now: d("2026-12-07T23:59:00Z"),
    });
    expect(grace.state).toBe("grace");
    expect(grace.graceEndsAt?.toISOString()).toBe("2026-12-08T00:00:00.000Z");
    const ro = billingStatus({
      ...base,
      status: "trial",
      trialEndsAt,
      now: d("2026-12-08T00:00:00Z"),
    });
    expect(ro).toMatchObject({ state: "read_only", readOnly: true });
  });
  it("an unpaid invoice past due starts the grace even inside a paid period", () => {
    const s = billingStatus({
      ...base,
      status: "active",
      currentPeriodEnd: d("2027-01-01T00:00:00Z"),
      oldestOpenDueAt: d("2026-12-05T00:00:00Z"),
      now: d("2026-12-09T00:00:00Z"),
    });
    expect(s.state).toBe("grace");
    expect(s.dueSince?.toISOString()).toBe("2026-12-05T00:00:00.000Z");
  });
  it("an invoice not yet due does not count", () => {
    const s = billingStatus({
      ...base,
      status: "active",
      currentPeriodEnd: d("2027-01-01T00:00:00Z"),
      oldestOpenDueAt: d("2026-12-20T00:00:00Z"),
      now: d("2026-12-09T00:00:00Z"),
    });
    expect(s.state).toBe("active");
  });
  it("cancelled is read-only", () => {
    expect(billingStatus({ ...base, status: "cancelled", now: new Date() }).readOnly).toBe(true);
  });
});

describe("MRR", () => {
  it("spreads terms over months and ignores trials and read-only", () => {
    expect(
      monthlyRecurring({
        planCode: "ultra",
        state: "active",
        recurringPaisa: 12_000_00,
        termMonths: 12,
      }),
    ).toBe(1_000_00);
    const s = summariseMrr([
      { planCode: "business", state: "active", recurringPaisa: 1_400_00, termMonths: 1 },
      { planCode: "business", state: "grace", recurringPaisa: 7_560_00, termMonths: 6 },
      { planCode: "starter", state: "trial", recurringPaisa: 0, termMonths: 1 },
      { planCode: "ultra", state: "read_only", recurringPaisa: 5_000_00, termMonths: 1 },
    ]);
    expect(s.mrrPaisa).toBe(1_400_00 + 1_260_00);
    expect(s.arrPaisa).toBe(s.mrrPaisa * 12);
    expect(s.atRiskPaisa).toBe(1_260_00);
    expect(s.counts).toMatchObject({ active: 1, grace: 1, trial: 1, read_only: 1 });
    expect(s.byPlan[0]).toMatchObject({ planCode: "business", tenants: 2 });
  });
});

describe("comparison table", () => {
  it("follows the entitlements map exactly", () => {
    const rows = comparisonRows();
    for (const r of rows) {
      for (const code of ["starter", "business", "ultra", "pos"] as const) {
        expect(r.plans[code]).toBe(PLAN_FEATURES[code].has(r.feature));
      }
    }
    expect(rows.find((r) => r.feature === "housekeeping")?.plans.starter).toBe(true);
    expect(rows.find((r) => r.feature === "ai")?.plans.business).toBe(false);
    expect(new Set(rows.map((r) => r.feature)).size).toBe(rows.length);
  });
});
