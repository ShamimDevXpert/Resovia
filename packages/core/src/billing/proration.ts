import { daysBetweenCeil } from "./dates";

export type Proration = {
  totalDays: number;
  remainingDays: number;
  /** Unused part of what was paid for the current period. */
  creditPaisa: number;
  /** The new plan for the rest of the period. */
  chargePaisa: number;
  /** charge − credit. Positive = owed now; zero or negative = nothing to pay. */
  netPaisa: number;
};

/**
 * Day-based proration over the current paid period. Both period amounts are
 * for the whole period (after term discounts), so a 12-month customer keeps
 * their discount on the remainder.
 */
export function prorate(input: {
  periodStart: Date;
  periodEnd: Date;
  at: Date;
  oldPeriodPaisa: number;
  newPeriodPaisa: number;
}): Proration {
  const totalDays = Math.max(1, daysBetweenCeil(input.periodStart, input.periodEnd));
  const at = input.at < input.periodStart ? input.periodStart : input.at;
  const remainingDays = Math.min(totalDays, daysBetweenCeil(at, input.periodEnd));
  const share = (amount: number) => Math.round((amount * remainingDays) / totalDays);
  const creditPaisa = share(input.oldPeriodPaisa);
  const chargePaisa = share(input.newPeriodPaisa);
  return {
    totalDays,
    remainingDays,
    creditPaisa,
    chargePaisa,
    netPaisa: chargePaisa - creditPaisa,
  };
}

export type ChangeKind = "same" | "upgrade" | "downgrade";

/**
 * An upgrade (the new plan costs more per period, or unlocks a plan higher up)
 * starts now with a prorated invoice. A downgrade waits for the renewal: the
 * customer keeps what they paid for, and no data is ever removed.
 */
export function classifyChange(input: {
  oldPeriodPaisa: number;
  newPeriodPaisa: number;
  sameTerms: boolean;
}): ChangeKind {
  if (input.sameTerms) return "same";
  return input.newPeriodPaisa > input.oldPeriodPaisa ? "upgrade" : "downgrade";
}
