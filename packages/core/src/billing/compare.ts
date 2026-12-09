import { PLAN_FEATURES, type Feature, type PlanCode } from "../entitlements";
import { MODULES, type Label } from "../modules";

export type CompareRow = {
  feature: Feature;
  label: Label;
  /** Which standard plans include it. Custom includes anything on request. */
  plans: Record<Exclude<PlanCode, "custom">, boolean>;
};

const EXTRA_LABELS: Partial<Record<Feature, Label>> = {
  hr_full: { en: "Full HR: schedules, leave and payroll", bn: "পূর্ণ এইচআর: সময়সূচি, ছুটি ও বেতন" },
  website_custom_domain: { en: "Your own website domain", bn: "নিজের ওয়েবসাইট ডোমেইন" },
  multi_property: { en: "Several properties in one account", bn: "এক অ্যাকাউন্টে একাধিক প্রপার্টি" },
};

/**
 * Feature comparison rows for the pricing page, built from the entitlements map
 * (never from hand-written plan names) so the table cannot drift from gating.
 */
export function comparisonRows(): CompareRow[] {
  const rows: CompareRow[] = [];
  const seen = new Set<Feature>();
  const push = (feature: Feature, label: Label) => {
    if (seen.has(feature)) return;
    seen.add(feature);
    rows.push({
      feature,
      label,
      plans: {
        starter: PLAN_FEATURES.starter.has(feature),
        business: PLAN_FEATURES.business.has(feature),
        ultra: PLAN_FEATURES.ultra.has(feature),
        pos: PLAN_FEATURES.pos.has(feature),
      },
    });
  };
  for (const m of MODULES) {
    if (!m.feature || m.platformOnly) continue;
    push(m.feature, m.label);
  }
  for (const [feature, label] of Object.entries(EXTRA_LABELS) as [Feature, Label][]) {
    push(feature, label);
  }
  return rows;
}
