"use client";
import { PLAN_LABELS } from "@resovia/core";
import { cn } from "@resovia/ui";
import { useLocale, useT } from "@/i18n/client";
import s from "./landing.module.css";
import { FITTING_PLAN, type LandingPlan } from "./property-types";
import { Rich } from "./rich";
import { useSelection } from "./selection";

const PLANS: LandingPlan[] = ["starter", "business", "ultra", "custom"];
const POINTS = [1, 2, 3] as const;

/** Plans without amounts: prices are shared in the demo, not on the public site. */
export function Plans() {
  const t = useT();
  const { type } = useSelection();
  return (
    <>
      <div className={s.plans}>
        {PLANS.map((code) => (
          <PlanCard key={code} code={code} fits={FITTING_PLAN[type] === code} />
        ))}
      </div>
      <p className={s.planFoot}>
        <Rich text={t("landing.plans.foot")} />
      </p>
    </>
  );
}

function PlanCard({ code, fits }: { code: LandingPlan; fits: boolean }) {
  const t = useT();
  const locale = useLocale();
  return (
    <article className={cn(s.plan, fits && s.fits)} data-plan={code}>
      <span className={s.fitsBadge}>{t("landing.plans.fits")}</span>
      <h3>{PLAN_LABELS[code][locale]}</h3>
      <p className={s.desc}>{t(`landing.plans.${code}.desc`)}</p>
      <ul>
        {POINTS.map((n) => (
          <li key={n}>{t(`landing.plans.${code}.point${n}`)}</li>
        ))}
      </ul>
      <a className={cn(s.btn, fits ? s.btnBrand : s.btnGhost)} href="#demo">
        {t("landing.plans.talk")}
      </a>
    </article>
  );
}
