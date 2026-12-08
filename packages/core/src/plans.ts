import type { PlanCode } from "./entitlements";

export const PROPERTY_TYPES = [
  "home",
  "guesthouse",
  "hotel",
  "resort",
  "restaurant",
  "hotel_group",
] as const;
export type PropertyType = (typeof PROPERTY_TYPES)[number];

const SUGGESTION: Record<PropertyType, PlanCode> = {
  home: "starter",
  guesthouse: "starter",
  hotel: "business",
  resort: "ultra",
  restaurant: "pos",
  hotel_group: "ultra",
};

export function suggestPlan(type: PropertyType): PlanCode {
  return SUGGESTION[type];
}

export const PLAN_LABELS: Record<PlanCode, { en: string; bn: string }> = {
  starter: { en: "Starter", bn: "স্টার্টার" },
  business: { en: "Business", bn: "বিজনেস" },
  ultra: { en: "Ultra", bn: "আল্ট্রা" },
  custom: { en: "Custom", bn: "কাস্টম" },
  pos: { en: "POS", bn: "পস" },
};

/** Defaults for a new property. Rates are basis points (1500 = 15%). */
export const PROPERTY_DEFAULTS = {
  timezone: "Asia/Dhaka",
  currency: "BDT",
  vatBps: 1500,
  serviceChargeBps: 1000,
} as const;
