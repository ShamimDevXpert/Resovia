import type { PlanCode } from "../entitlements";
import type { BillingState } from "./state";

export type MrrRow = {
  planCode: PlanCode;
  state: BillingState;
  /** What the subscription renews at per term, after discounts. */
  recurringPaisa: number;
  termMonths: number;
};

/** A paying subscription's monthly share. Trials, read-only and cancelled count zero. */
export const monthlyRecurring = (row: MrrRow): number =>
  row.state === "active" || row.state === "grace"
    ? Math.round(row.recurringPaisa / Math.max(1, row.termMonths))
    : 0;

export type MrrSummary = {
  mrrPaisa: number;
  arrPaisa: number;
  byPlan: { planCode: PlanCode; tenants: number; mrrPaisa: number }[];
  counts: Record<BillingState, number>;
  /** Monthly revenue held by businesses in grace (at risk of going read-only). */
  atRiskPaisa: number;
};

export function summariseMrr(rows: readonly MrrRow[]): MrrSummary {
  const counts: Record<BillingState, number> = {
    trial: 0,
    active: 0,
    grace: 0,
    read_only: 0,
    cancelled: 0,
  };
  const byPlan = new Map<PlanCode, { tenants: number; mrrPaisa: number }>();
  let mrr = 0;
  let atRisk = 0;
  for (const row of rows) {
    counts[row.state] += 1;
    const m = monthlyRecurring(row);
    mrr += m;
    if (row.state === "grace") atRisk += m;
    const entry = byPlan.get(row.planCode) ?? { tenants: 0, mrrPaisa: 0 };
    if (m > 0) {
      entry.tenants += 1;
      entry.mrrPaisa += m;
    }
    byPlan.set(row.planCode, entry);
  }
  return {
    mrrPaisa: mrr,
    arrPaisa: mrr * 12,
    byPlan: [...byPlan.entries()]
      .map(([planCode, v]) => ({ planCode, ...v }))
      .sort((a, b) => b.mrrPaisa - a.mrrPaisa),
    counts,
    atRiskPaisa: atRisk,
  };
}
