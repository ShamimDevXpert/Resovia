"use client";
import { PLAN_LABELS } from "@resovia/core";
import {
  activationFee,
  launchActive,
  quote,
  termDiscountBps,
  type TermMonths,
} from "@resovia/core/billing";
import { cn } from "@resovia/ui";
import { useState } from "react";
import { day, num, pct, taka } from "@/components/billing/format";
import type { PlanJson, PricingData } from "@/components/billing/types";
import { useLocale, useT } from "@/i18n/client";
import s from "./landing.module.css";
import { FITTING_PLAN, type LandingPlan } from "./property-types";
import { Rich } from "./rich";
import { MAX_ROOMS, useSelection } from "./selection";

const PLANS: LandingPlan[] = ["starter", "business", "ultra", "custom"];
const TERMS: TermMonths[] = [1, 6, 12];
const POINTS = [1, 2, 3] as const;

export function Plans({ data }: { data: PricingData }) {
  const t = useT();
  const locale = useLocale();
  const { type, rooms, setRooms } = useSelection();
  const [term, setTerm] = useState<TermMonths>(1);
  const plans = PLANS.flatMap((code) => {
    const plan = data.plans.find((p) => p.code === code);
    return plan ? [{ code, plan }] : [];
  });
  const launchEnd = plans.find(({ plan }) => launchActive(plan, data.today))?.plan.launchEndsOn;

  return (
    <>
      <div className={s.priceControls}>
        <div className={s.term} role="group" aria-label={t("landing.pricing.term")}>
          {TERMS.map((m) => {
            const save = Math.max(0, ...plans.map(({ plan }) => termDiscountBps(plan, m)));
            return (
              <button
                key={m}
                type="button"
                className={cn(m === term && s.on)}
                aria-pressed={m === term}
                onClick={() => setTerm(m)}
              >
                {t(`pricing.term.${m}`)}{" "}
                {save > 0 && (
                  <span className={s.save}>
                    {t("pricing.term.save", { pct: num(pct(save), locale) })}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <div className={s.rooms}>
          <label htmlFor="landing-rooms">{t("landing.pricing.rooms")}</label>
          <div className={s.stepper}>
            <button
              type="button"
              aria-label={t("landing.pricing.fewer")}
              onClick={() => setRooms(rooms - 1)}
            >
              −
            </button>
            <output htmlFor="landing-rooms" data-testid="landing-room-count">
              {num(rooms, locale)}
            </output>
            <button
              type="button"
              aria-label={t("landing.pricing.more")}
              onClick={() => setRooms(rooms + 1)}
            >
              +
            </button>
          </div>
          <input
            id="landing-rooms"
            className={s.range}
            type="range"
            min={1}
            max={MAX_ROOMS}
            value={rooms}
            aria-label={t("landing.pricing.roomsAria")}
            onChange={(e) => setRooms(e.target.valueAsNumber)}
            style={{ ["--fill" as string]: `${((rooms - 1) / (MAX_ROOMS - 1)) * 100}%` }}
          />
        </div>
        <p className={s.launchNote}>
          {t("landing.pricing.note")}
          {launchEnd && ` ${t("landing.pricing.launchNote", { date: day(launchEnd, locale) })}`}
        </p>
      </div>
      <div className={s.plans}>
        {plans.map(({ code, plan }) => (
          <PlanCard
            key={code}
            code={code}
            plan={plan}
            fits={FITTING_PLAN[type] === code}
            rooms={rooms}
            term={term}
            today={data.today}
          />
        ))}
      </div>
      <p className={s.priceFoot}>
        <Rich text={t("landing.pricing.foot")} />
      </p>
    </>
  );
}

function PlanCard({
  code,
  plan,
  fits,
  rooms,
  term,
  today,
}: {
  code: LandingPlan;
  plan: PlanJson;
  fits: boolean;
  rooms: number;
  term: TermMonths;
  today: string;
}) {
  const t = useT();
  const locale = useLocale();
  const quoteOnly = plan.pricePerUnitMonthPaisa === null;
  return (
    <article className={cn(s.plan, fits && s.fits)} data-plan={code}>
      <span className={s.fitsBadge}>{t("landing.pricing.fits")}</span>
      <h3>{PLAN_LABELS[code][locale]}</h3>
      <p className={s.desc}>{t(`landing.pricing.${code}.desc`)}</p>
      {quoteOnly ? (
        <>
          <div className={s.price}>{t("landing.pricing.quoted")}</div>
          <p className={s.perroom}>
            {t("landing.pricing.quotedLine1")}
            <br />
            {t("landing.pricing.quotedLine2")}
          </p>
        </>
      ) : (
        <PlanPrice plan={plan} rooms={rooms} term={term} today={today} />
      )}
      <ul>
        {POINTS.map((n) => (
          <li key={n}>{t(`landing.pricing.${code}.point${n}`)}</li>
        ))}
      </ul>
      <a className={cn(s.btn, fits ? s.btnBrand : s.btnGhost)} href="#demo">
        {t(quoteOnly ? "landing.pricing.talk" : "landing.pricing.seeDemo")}
      </a>
      <p className={s.meta}>
        {quoteOnly
          ? t("landing.pricing.quotedMeta")
          : t("landing.pricing.meta", {
              price: taka(activationFee(plan, today), locale),
              pct: num(pct(plan.bookingCommissionBps), locale),
            })}
      </p>
    </article>
  );
}

function PlanPrice({
  plan,
  rooms,
  term,
  today,
}: {
  plan: PlanJson;
  rooms: number;
  term: TermMonths;
  today: string;
}) {
  const t = useT();
  const locale = useLocale();
  /** Headline amounts are shown in whole Taka. */
  const whole = (paisa: number) => taka(Math.round(paisa / 100) * 100, locale);

  if (plan.maxUnits !== null && rooms > plan.maxUnits) {
    return (
      <>
        <div className={s.price}>
          {t("landing.pricing.upTo", { n: num(plan.maxUnits, locale) })}
        </div>
        <p className={s.perroom}>{t("landing.pricing.upToHint", { n: num(rooms, locale) })}</p>
      </>
    );
  }

  const q = quote(plan, { units: rooms, termMonths: term, today });
  const billed =
    q.billedUnits > rooms
      ? t("landing.pricing.forMinimum", { n: num(q.billedUnits, locale) })
      : rooms === 1
        ? t("landing.pricing.forOneRoom")
        : t("landing.pricing.forRooms", { n: num(rooms, locale) });
  return (
    <>
      <div className={s.price}>
        {whole(q.effectiveMonthlyPaisa)}
        <small> {t("landing.pricing.perMonth")}</small>
      </div>
      <p className={s.perroom}>
        {t("landing.pricing.perRoom", { price: taka(q.unitPricePaisa, locale) })}
        {q.listUnitPricePaisa > q.unitPricePaisa && (
          <>
            {" · "}
            <s>{t("landing.pricing.regular", { price: taka(q.listUnitPricePaisa, locale) })}</s>
          </>
        )}
        <br />
        {plan.launchEndsOn !== null &&
          launchActive(plan, today) &&
          `${t("landing.pricing.launchUntil", { date: day(plan.launchEndsOn, locale) })} · `}
        {billed}
        {term > 1 && (
          <>
            <br />
            {t("landing.pricing.forTerm", {
              total: whole(q.subscriptionPaisa),
              months: num(term, locale),
              pct: num(pct(q.discountBps), locale),
            })}
          </>
        )}
      </p>
    </>
  );
}
