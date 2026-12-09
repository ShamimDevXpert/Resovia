import {
  cheapestPlanFor,
  MODULE_GROUPS,
  MODULES,
  PLAN_LABELS,
  showsModule,
  type Feature,
  type ModuleGroupId,
} from "@resovia/core";
import type { Locale } from "@/i18n";

export type NavTab = { slug: string; href: string; label: string };
export type NavItem = {
  id: string;
  href: string;
  label: string;
  icon: string;
  group: ModuleGroupId;
  locked: boolean;
  /** Plan label shown on the lock badge, e.g. "Business". */
  lockPlan: string | null;
  tabs: NavTab[];
};
export type NavGroup = { id: ModuleGroupId; label: string; items: NavItem[] };

/**
 * Builds the sidebar from the module registry, marking modules the plan does
 * not include. Restaurant-only tenants do not see hotel modules at all.
 */
export function buildNav(opts: {
  locale: Locale;
  features: readonly Feature[];
  isPlatformAdmin: boolean;
}): NavGroup[] {
  const features = new Set(opts.features);
  return MODULE_GROUPS.map((g) => ({
    id: g.id,
    label: g.label[opts.locale],
    items: MODULES.filter(
      (m) =>
        m.group === g.id && (!m.platformOnly || opts.isPlatformAdmin) && showsModule(m, features),
    ).map((m) => {
      const locked = m.feature !== null && !features.has(m.feature);
      return {
        id: m.id,
        href: m.href,
        label: m.label[opts.locale],
        icon: m.icon,
        group: m.group,
        locked,
        lockPlan: locked && m.feature ? PLAN_LABELS[cheapestPlanFor(m.feature)][opts.locale] : null,
        tabs: m.tabs.map((t) => ({
          slug: t.slug,
          href: `${m.href}/${t.slug}`,
          label: t.label[opts.locale],
        })),
      };
    }),
  })).filter((g) => g.items.length > 0);
}
