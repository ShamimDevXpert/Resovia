"use client";
import { PLAN_LABELS, PROPERTY_TYPES, type PlanCode, type PropertyType } from "@resovia/core";
import { cn } from "@resovia/ui";
import { useLocale, useT } from "@/i18n/client";
import s from "./landing.module.css";
import { Rich } from "./rich";
import { useSelection } from "./selection";

export type LandingPlan = Exclude<PlanCode, "pos">;

/**
 * Plan highlighted per property type. Differs from core's `suggestPlan` where
 * this page has no matching card or offer: POS is not sold here (a restaurant
 * sees Business), and a hotel group is sent to Custom.
 */
export const FITTING_PLAN: Record<PropertyType, LandingPlan> = {
  home: "starter",
  guesthouse: "starter",
  hotel: "business",
  resort: "ultra",
  restaurant: "business",
  hotel_group: "custom",
};

const ICONS: Record<PropertyType, React.ReactNode> = {
  home: (
    <>
      <path d="M3 10.5 12 3l9 7.5" />
      <path d="M5 9.5V21h14V9.5" />
      <path d="M9.5 21v-6h5v6" />
    </>
  ),
  guesthouse: (
    <>
      <path d="M4 21V8l8-5 8 5v13" />
      <path d="M2 21h20" />
      <path d="M9 21v-5h6v5" />
      <circle cx="12" cy="10" r="1.6" />
    </>
  ),
  hotel: (
    <>
      <rect x="5" y="3" width="14" height="18" rx="1" />
      <path d="M9 7h2M13 7h2M9 11h2M13 11h2M9 15h2M13 15h2" />
      <path d="M10 21v-3h4v3" />
    </>
  ),
  resort: (
    <>
      <path d="M12 21v-8" />
      <path d="M12 13c-4 0-7-2.5-8-6 3.5-.5 6.5 1 8 4 1.5-3 4.5-4.5 8-4-1 3.5-4 6-8 6Z" />
      <path d="M4 21h16" />
    </>
  ),
  restaurant: (
    <>
      <path d="M6 3v7a2 2 0 0 0 2 2v9" />
      <path d="M6 3v4M10 3v4M8 3v4" />
      <path d="M17 3c-1.7 1.5-2.5 4-2.5 6.5 0 2 .8 3 2.5 3V21" />
    </>
  ),
  hotel_group: (
    <>
      <rect x="3" y="8" width="8" height="13" />
      <rect x="13" y="3" width="8" height="18" />
      <path d="M6.5 12h1M6.5 16h1M16.5 7h1M16.5 11h1M16.5 15h1" />
    </>
  ),
};

export function PropertyTypes() {
  const t = useT();
  const locale = useLocale();
  const { type, setType } = useSelection();
  return (
    <>
      <div className={s.propGrid} role="group" aria-label={t("landing.properties.group")}>
        {PROPERTY_TYPES.map((p) => (
          <button
            key={p}
            type="button"
            className={cn(s.prop, p === type && s.on)}
            aria-pressed={p === type}
            onClick={() => setType(p)}
          >
            <svg
              width="30"
              height="30"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
            >
              {ICONS[p]}
            </svg>
            {t(`pricing.types.${p}`)}
          </button>
        ))}
      </div>
      <p className={s.propNote}>
        <Rich
          text={t("landing.properties.note", {
            type: t(`pricing.types.${type}`).toLowerCase(),
            plan: PLAN_LABELS[FITTING_PLAN[type]][locale],
          })}
        />
      </p>
    </>
  );
}
