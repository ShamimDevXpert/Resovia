import { applyBps } from "../money";
import { dayOfWeek, isWithin, type IsoDate } from "./dates";
import type {
  Adjustment,
  Paisa,
  PriceSource,
  RateOverrideInput,
  RatePlanInput,
} from "./types";

export const applyAdjustment = (base: Paisa, adjustment: Adjustment): Paisa => {
  const raw =
    adjustment.mode === "fixed"
      ? adjustment.value
      : adjustment.mode === "amount"
        ? base + adjustment.value
        : base + applyBps(base, adjustment.value);
  return Math.max(0, Math.round(raw));
};

const appliesToRoomType = (plan: RatePlanInput, roomTypeId: string): boolean =>
  plan.roomTypeId === null || plan.roomTypeId === roomTypeId;

const matchesSeason = (plan: RatePlanInput, date: IsoDate): boolean =>
  plan.startDate !== null && isWithin(date, plan.startDate, plan.endDate);

const matchesWeekend = (plan: RatePlanInput, date: IsoDate, weekendDays: number[]): boolean => {
  if (plan.startDate !== null && date < plan.startDate) return false;
  if (plan.endDate !== null && date >= plan.endDate) return false;
  const days = plan.daysOfWeek.length > 0 ? plan.daysOfWeek : weekendDays;
  return days.includes(dayOfWeek(date));
};

/**
 * Among matching rules: highest priority, then room-type specific over
 * property-wide, then lowest id so the answer never depends on row order.
 */
const pickRule = (rules: RatePlanInput[]): RatePlanInput | undefined =>
  [...rules].sort(
    (a, b) =>
      b.priority - a.priority ||
      Number(b.roomTypeId !== null) - Number(a.roomTypeId !== null) ||
      a.id.localeCompare(b.id),
  )[0];

export type PriceRules = {
  baseRate: Paisa;
  roomTypeId: string;
  weekendDays: number[];
  ratePlans: RatePlanInput[];
  override: RateOverrideInput | undefined;
};

/** Order: override → seasonal → weekend → base. The first that applies wins; rules never stack. */
export const resolvePrice = (
  date: IsoDate,
  rules: PriceRules,
): { price: Paisa; priceSource: PriceSource } => {
  if (rules.override && rules.override.price !== null) {
    return { price: Math.max(0, rules.override.price), priceSource: "override" };
  }

  const candidates = rules.ratePlans.filter(
    (plan) => plan.isActive && appliesToRoomType(plan, rules.roomTypeId),
  );

  const season = pickRule(
    candidates.filter((plan) => plan.kind === "seasonal" && matchesSeason(plan, date)),
  );
  if (season) {
    return { price: applyAdjustment(rules.baseRate, season.adjustment), priceSource: "seasonal" };
  }

  const weekend = pickRule(
    candidates.filter(
      (plan) => plan.kind === "weekend" && matchesWeekend(plan, date, rules.weekendDays),
    ),
  );
  if (weekend) {
    return { price: applyAdjustment(rules.baseRate, weekend.adjustment), priceSource: "weekend" };
  }

  return { price: rules.baseRate, priceSource: "base" };
};
