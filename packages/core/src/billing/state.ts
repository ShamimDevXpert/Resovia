import { GRACE_DAYS } from "./prices";
import { addDaysUtc } from "./dates";

export const BILLING_STATES = ["trial", "active", "grace", "read_only", "cancelled"] as const;
export type BillingState = (typeof BILLING_STATES)[number];

export type BillingStatus = {
  state: BillingState;
  /** When the unpaid bill fell due (null when nothing is overdue). */
  dueSince: Date | null;
  /** Last moment before read-only (null when nothing is overdue). */
  graceEndsAt: Date | null;
  /** Writes are refused, reads keep working. Data is never deleted. */
  readOnly: boolean;
};

/**
 * Where a subscription stands right now. Paid-through is the trial end for a
 * trial and the period end for a paid plan; an open invoice past its due date
 * counts too. Past due → `grace` for GRACE_DAYS → `read_only`.
 */
export function billingStatus(input: {
  status: "trial" | "active" | "past_due" | "cancelled";
  trialEndsAt: Date | null;
  currentPeriodEnd: Date | null;
  /** Due date of the oldest unpaid invoice, if any. */
  oldestOpenDueAt: Date | null;
  now: Date;
  graceDays?: number;
}): BillingStatus {
  const grace = input.graceDays ?? GRACE_DAYS;
  if (input.status === "cancelled") {
    return { state: "cancelled", dueSince: null, graceEndsAt: null, readOnly: true };
  }
  const paidThrough = input.status === "trial" ? input.trialEndsAt : input.currentPeriodEnd;
  const candidates = [paidThrough, input.oldestOpenDueAt].filter(
    (d): d is Date => d !== null && d.getTime() <= input.now.getTime(),
  );
  // A trial or plan with no end date at all (legacy rows) never lapses on its own.
  const dueSince = candidates.length
    ? new Date(Math.min(...candidates.map((d) => d.getTime())))
    : null;
  const base: BillingState = input.status === "trial" ? "trial" : "active";
  if (!dueSince) return { state: base, dueSince: null, graceEndsAt: null, readOnly: false };
  const graceEndsAt = addDaysUtc(dueSince, grace);
  if (input.now.getTime() < graceEndsAt.getTime()) {
    return { state: "grace", dueSince, graceEndsAt, readOnly: false };
  }
  return { state: "read_only", dueSince, graceEndsAt, readOnly: true };
}
