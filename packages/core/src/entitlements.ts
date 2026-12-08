/**
 * Plan → feature map. Single source of truth for module gating, used by the API
 * (`requireFeature`), the web sidebar (lock badges) and later the mobile app.
 */

export const PLAN_CODES = ["starter", "business", "ultra", "custom", "pos"] as const;
export type PlanCode = (typeof PLAN_CODES)[number];

export const FEATURES = [
  "dashboard",
  "bookings",
  "rooms",
  "housekeeping",
  "guests",
  "meals",
  "staff",
  "hr_full",
  "inventory",
  "services",
  "rates",
  "payments",
  "cashbox",
  "finance",
  "expenses",
  "billing",
  "restaurant",
  "reports",
  "communication",
  "website",
  "website_custom_domain",
  "settings",
  "help",
  "ai",
  "multi_property",
] as const;
export type Feature = (typeof FEATURES)[number];

const CORE: Feature[] = ["dashboard", "settings", "help", "billing", "reports"];
const MONEY: Feature[] = ["payments", "cashbox", "rates"];
const STAY: Feature[] = ["bookings", "rooms", "housekeeping", "guests", "website"];

const STARTER: Feature[] = [...CORE, ...MONEY, ...STAY];
const BUSINESS: Feature[] = [
  ...STARTER,
  "meals",
  "services",
  "expenses",
  "staff",
  "inventory",
  "finance",
  "communication",
  "restaurant",
  "website_custom_domain",
];
const ULTRA: Feature[] = [...BUSINESS, "hr_full", "ai", "multi_property"];
const POS: Feature[] = [...CORE, ...MONEY, "expenses", "staff", "inventory", "restaurant"];

export const PLAN_FEATURES: Record<Exclude<PlanCode, "custom">, ReadonlySet<Feature>> = {
  starter: new Set(STARTER),
  business: new Set(BUSINESS),
  ultra: new Set(ULTRA),
  pos: new Set(POS),
};

/** Order used to find the cheapest plan that unlocks a feature. */
export const PLAN_UPGRADE_ORDER: Exclude<PlanCode, "custom">[] = ["starter", "business", "ultra"];

export type SubscriptionLike = {
  planCode: PlanCode;
  status?: "trial" | "active" | "past_due" | "cancelled";
  /** Only used by the Custom plan, or as extra add-ons on any plan. */
  customFeatures?: readonly string[] | null;
};

export function featuresFor(sub: SubscriptionLike): Set<Feature> {
  if (sub.status === "cancelled") return new Set(["billing", "settings", "help"]);
  const base =
    sub.planCode === "custom" ? new Set<Feature>(CORE) : new Set(PLAN_FEATURES[sub.planCode]);
  for (const f of sub.customFeatures ?? []) {
    if (isFeature(f)) base.add(f);
  }
  return base;
}

export function hasFeature(sub: SubscriptionLike | null | undefined, feature: Feature): boolean {
  if (!sub) return false;
  return featuresFor(sub).has(feature);
}

/** Cheapest standard plan that unlocks the feature, for "Upgrade to …" badges. */
export function cheapestPlanFor(feature: Feature): PlanCode {
  for (const plan of PLAN_UPGRADE_ORDER) {
    if (PLAN_FEATURES[plan].has(feature)) return plan;
  }
  return "custom";
}

export function isFeature(value: string): value is Feature {
  return (FEATURES as readonly string[]).includes(value);
}
