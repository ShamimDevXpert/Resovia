import { applyBps } from "../money";
import { diffDays, isWithin, type IsoDate } from "./dates";
import type { Paisa } from "./types";

/** One row of discounts. Validity is half-open [validFrom, validTo); null = unbounded. */
export type DiscountInput = {
  id: string;
  name: string;
  type: "percent" | "fixed";
  /** Basis points for percent, paisa per stay for fixed. */
  value: number;
  /** Empty = every room type. */
  roomTypeIds: string[];
  validFrom: IsoDate | null;
  validTo: IsoDate | null;
  minNights: number;
  maxDiscount: Paisa | null;
  autoApply: boolean;
  isActive: boolean;
};

export type PromoCodeInput = {
  code: string;
  discountId: string;
  maxUses: number | null;
  usedCount: number;
  validFrom: IsoDate | null;
  validTo: IsoDate | null;
  isActive: boolean;
};

export type StayInput = {
  roomTypeId: string;
  checkIn: IsoDate;
  checkOut: IsoDate;
  /** Room charges before discount, in paisa. */
  subtotal: Paisa;
};

export type DiscountRejection =
  "inactive" | "not_started" | "expired" | "used_up" | "room_type" | "min_nights" | "unknown_code";

export type AppliedDiscount = {
  discountId: string;
  name: string;
  amount: Paisa;
  source: "auto" | "promo";
  code?: string;
};

const withinWindow = (
  date: IsoDate,
  from: IsoDate | null,
  to: IsoDate | null,
): "ok" | "not_started" | "expired" => {
  if (from !== null && date < from) return "not_started";
  if (to !== null && !isWithin(date, from ?? date, to)) return "expired";
  return "ok";
};

/** Why a discount cannot apply to this stay, or null when it can. The check-in date decides validity. */
export const discountRejection = (
  discount: DiscountInput,
  stay: StayInput,
): DiscountRejection | null => {
  if (!discount.isActive) return "inactive";
  const window = withinWindow(stay.checkIn, discount.validFrom, discount.validTo);
  if (window !== "ok") return window;
  if (discount.roomTypeIds.length > 0 && !discount.roomTypeIds.includes(stay.roomTypeId)) {
    return "room_type";
  }
  if (diffDays(stay.checkIn, stay.checkOut) < discount.minNights) return "min_nights";
  return null;
};

/** Paisa taken off the subtotal: never more than the subtotal or the discount's cap. */
export const discountAmount = (discount: DiscountInput, subtotal: Paisa): Paisa => {
  const raw = discount.type === "percent" ? applyBps(subtotal, discount.value) : discount.value;
  const capped = discount.maxDiscount === null ? raw : Math.min(raw, discount.maxDiscount);
  return Math.max(0, Math.min(capped, subtotal));
};

export type PromoCheck =
  { ok: true; discount: AppliedDiscount } | { ok: false; reason: DiscountRejection };

/** Checks a guest-entered code. Codes match case-insensitively. */
export const checkPromoCode = (
  code: string,
  stay: StayInput,
  promoCodes: PromoCodeInput[],
  discounts: DiscountInput[],
): PromoCheck => {
  const wanted = code.trim().toLowerCase();
  const promo = promoCodes.find((p) => p.code.toLowerCase() === wanted);
  const discount = promo && discounts.find((d) => d.id === promo.discountId);
  if (!promo || !discount) return { ok: false, reason: "unknown_code" };
  if (!promo.isActive) return { ok: false, reason: "inactive" };
  const window = withinWindow(stay.checkIn, promo.validFrom, promo.validTo);
  if (window !== "ok") return { ok: false, reason: window };
  if (promo.maxUses !== null && promo.usedCount >= promo.maxUses) {
    return { ok: false, reason: "used_up" };
  }
  const rejection = discountRejection(discount, stay);
  if (rejection) return { ok: false, reason: rejection };
  return {
    ok: true,
    discount: {
      discountId: discount.id,
      name: discount.name,
      amount: discountAmount(discount, stay.subtotal),
      source: "promo",
      code: promo.code,
    },
  };
};

/**
 * Discounts never stack: the stay gets the single largest of the eligible
 * automatic discounts and the promo code (if one was entered and is valid).
 * On a tie the promo code wins, so the guest sees the code they typed applied.
 */
export const bestDiscount = (
  stay: StayInput,
  discounts: DiscountInput[],
  promo?: PromoCheck,
): AppliedDiscount | null => {
  const auto = discounts
    .filter((d) => d.autoApply && discountRejection(d, stay) === null)
    .map((d): AppliedDiscount => ({
      discountId: d.id,
      name: d.name,
      amount: discountAmount(d, stay.subtotal),
      source: "auto",
    }));
  const candidates = promo?.ok ? [promo.discount, ...auto] : auto;
  const best = candidates.reduce<AppliedDiscount | null>(
    (top, next) => (top === null || next.amount > top.amount ? next : top),
    null,
  );
  return best && best.amount > 0 ? best : null;
};
