import type { PlanCode } from "@resovia/core";
import type { PlanPrice } from "@resovia/core/billing";
import { asc, eq } from "drizzle-orm";
import type { Tx } from "../client";
import { plans } from "../schema/index";
import { BillingError } from "./errors";

type PlanRow = typeof plans.$inferSelect;

export type PlanWithPrice = PlanPrice & { name: string; modules: string[]; sort: number };

export const toPlanPrice = (r: PlanRow): PlanWithPrice => ({
  code: r.code as PlanCode,
  name: r.name,
  modules: r.modules,
  sort: r.sort,
  unit: r.unit,
  pricePerUnitMonthPaisa: r.isQuoteOnly ? null : r.pricePerRoomMonthPaisa,
  launchPricePerUnitMonthPaisa: r.isQuoteOnly ? null : r.launchPricePerRoomMonthPaisa,
  launchEndsOn: r.launchEndsOn,
  activationFeePaisa: r.activationFeePaisa,
  launchActivationFeePaisa: r.launchActivationFeePaisa,
  bookingCommissionBps: r.bookingCommissionBps,
  minUnits: r.minUnits,
  maxUnits: r.maxUnits,
  discount6mBps: r.discount6mBps,
  discount12mBps: r.discount12mBps,
  isPublic: r.isPublic,
});

/** Active plans in display order. Readable by anyone (the pricing page uses it). */
export async function listPlans(tx: Tx): Promise<PlanWithPrice[]> {
  const rows = await tx
    .select()
    .from(plans)
    .where(eq(plans.isActive, true))
    .orderBy(asc(plans.sort));
  return rows.map(toPlanPrice);
}

export async function getPlan(tx: Tx, code: PlanCode): Promise<PlanWithPrice> {
  const [row] = await tx.select().from(plans).where(eq(plans.code, code));
  if (!row) throw new BillingError("not_found", "Unknown plan.");
  return toPlanPrice(row);
}
