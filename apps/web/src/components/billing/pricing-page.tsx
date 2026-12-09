"use client";
import {
  PLAN_FEATURES,
  PLAN_LABELS,
  suggestPlan,
  type PlanCode,
  type PropertyType,
} from "@resovia/core";
import {
  BillingRuleError,
  bookingCommission,
  comparisonRows,
  launchActive,
  quote,
  termDiscountBps,
  type Quote,
  type TermMonths,
} from "@resovia/core/billing";
import { Button, cn } from "@resovia/ui";
import {
  BedDoubleIcon,
  Building2Icon,
  CheckIcon,
  ChefHatIcon,
  HomeIcon,
  HotelIcon,
  MinusIcon,
  PalmtreeIcon,
  PlusIcon,
  SparklesIcon,
  TentTreeIcon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import { useLocale, useT } from "@/i18n/client";
import { day, num, pct, taka, type Locale } from "./format";
import type { PlanJson, PricingData } from "./types";

const TYPES: { type: PropertyType; icon: React.ReactNode }[] = [
  { type: "home", icon: <HomeIcon /> },
  { type: "guesthouse", icon: <TentTreeIcon /> },
  { type: "hotel", icon: <HotelIcon /> },
  { type: "resort", icon: <PalmtreeIcon /> },
  { type: "restaurant", icon: <ChefHatIcon /> },
  { type: "hotel_group", icon: <Building2Icon /> },
];

const ROOM_PLANS: PlanCode[] = ["starter", "business", "ultra", "custom"];
const TERMS: TermMonths[] = [1, 6, 12];
const MAX_SLIDER = { room: 200, outlet: 10 } as const;

const safeQuote = (
  plan: PlanJson,
  units: number,
  term: TermMonths,
  today: string,
): Quote | null => {
  try {
    return quote(plan, { units, termMonths: term, today });
  } catch (err) {
    if (err instanceof BillingRuleError) return null;
    throw err;
  }
};

/** The plan below this one in the ladder, for "Everything in X, plus". */
const PREVIOUS: Partial<Record<PlanCode, Exclude<PlanCode, "custom">>> = {
  business: "starter",
  ultra: "business",
};

export function PricingPage({ data }: { data: PricingData }) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const [term, setTerm] = React.useState<TermMonths>(1);
  const [type, setType] = React.useState<PropertyType>("hotel");
  const [rooms, setRooms] = React.useState(20);
  const [outlets, setOutlets] = React.useState(1);
  const restaurant = type === "restaurant";
  const unit = restaurant ? "outlet" : "room";
  const units = restaurant ? outlets : rooms;
  const setUnits = (n: number) => {
    const clamped = Math.max(1, Math.min(MAX_SLIDER[unit] * 5, Math.round(n) || 1));
    if (restaurant) setOutlets(clamped);
    else setRooms(clamped);
  };
  const suggested = suggestPlan(type);
  const byCode = new Map(data.plans.map((p) => [p.code, p]));
  const shown = (restaurant ? (["pos", "custom"] as PlanCode[]) : ROOM_PLANS)
    .map((c) => byCode.get(c))
    .filter((p): p is PlanJson => Boolean(p));
  const calcPlans = shown.filter((p) => p.pricePerUnitMonthPaisa !== null);
  const [calcCode, setCalcCode] = React.useState<PlanCode>("business");
  const calcPlan =
    calcPlans.find((p) => p.code === calcCode) ??
    calcPlans.find((p) => p.code === suggested) ??
    calcPlans[0];
  const launchEnd =
    data.plans.find((p) => p.launchEndsOn && launchActive(p, data.today))?.launchEndsOn ?? null;
  const maxDiscount = Math.max(0, ...data.plans.map((p) => p.discount12mBps));
  const sixDiscount = Math.max(0, ...data.plans.map((p) => p.discount6mBps));

  const pickType = (next: PropertyType) => {
    setType(next);
    const s = suggestPlan(next);
    if (s !== "custom") setCalcCode(s);
  };
  const signUp = (plan: PlanCode) =>
    `/sign-up?plan=${plan}&units=${units}&term=${term}&type=${type}`;

  return (
    <div className="min-h-dvh bg-background">
      <PublicHeader />
      <main className="mx-auto flex w-full max-w-6xl flex-col gap-14 px-4 pt-10 pb-20 lg:px-6">
        {/* Hero + controls */}
        <section className="flex flex-col items-center gap-5 text-center">
          <h1 className="max-w-3xl text-3xl font-semibold tracking-tight text-balance sm:text-4xl">
            {t("pricing.heroTitle")}
          </h1>
          <p className="max-w-2xl text-muted-foreground text-balance">{t("pricing.heroSub")}</p>
          <Segmented
            value={term}
            onChange={setTerm}
            options={TERMS.map((m) => ({
              value: m,
              label: t(`pricing.term.${m}` as "pricing.term.1"),
              badge:
                m === 1
                  ? null
                  : t("pricing.term.save", {
                      pct: num(pct(m === 6 ? sixDiscount : maxDiscount), locale),
                    }),
            }))}
          />
          <UnitsPicker
            label={t(restaurant ? "pricing.outlets" : "pricing.rooms")}
            value={units}
            max={MAX_SLIDER[unit]}
            onChange={setUnits}
            locale={locale}
            icon={restaurant ? <ChefHatIcon /> : <BedDoubleIcon />}
          />
          {launchEnd && (
            <p className="text-xs text-muted-foreground">
              {t("pricing.unitsHint", { date: day(launchEnd, locale) })}
            </p>
          )}
        </section>

        {/* Property type */}
        <section className="mx-auto flex w-full max-w-4xl flex-col gap-3 rounded-2xl border bg-card p-5 shadow-xs">
          <div className="text-center">
            <h2 className="font-semibold">{t("pricing.typeTitle")}</h2>
            <p className="text-sm text-muted-foreground">{t("pricing.typeHint")}</p>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6" role="radiogroup">
            {TYPES.map((x) => (
              <button
                key={x.type}
                type="button"
                role="radio"
                aria-checked={type === x.type}
                onClick={() => pickType(x.type)}
                className={cn(
                  "flex flex-col items-center gap-1.5 rounded-xl border px-3 py-3 text-sm transition-colors [&_svg]:size-5",
                  type === x.type
                    ? "border-primary bg-primary/8 text-primary"
                    : "hover:bg-muted text-muted-foreground",
                )}
              >
                {x.icon}
                <span className="font-medium text-foreground">
                  {t(`pricing.types.${x.type}` as "pricing.types.home")}
                </span>
              </button>
            ))}
          </div>
        </section>

        {/* Plan cards */}
        <section
          className={cn(
            "grid gap-4",
            shown.length >= 4
              ? "md:grid-cols-2 xl:grid-cols-4"
              : "mx-auto w-full max-w-3xl md:grid-cols-2",
          )}
        >
          {shown.map((plan) => (
            <PlanCard
              key={plan.code}
              plan={plan}
              units={units}
              term={term}
              today={data.today}
              highlighted={plan.code === suggested}
              locale={locale}
              signUpHref={signUp(plan.code)}
              onSeeTotal={() => {
                setCalcCode(plan.code);
                document.getElementById("total")?.scrollIntoView({ behavior: "smooth" });
              }}
            />
          ))}
        </section>

        {/* Total cost calculator */}
        {calcPlan && (
          <TotalCost
            plans={calcPlans}
            plan={calcPlan}
            onPlan={setCalcCode}
            term={term}
            onTerm={setTerm}
            units={units}
            onUnits={setUnits}
            today={data.today}
            locale={locale}
            onStart={() => router.push(signUp(calcPlan.code))}
            sixDiscount={sixDiscount}
            maxDiscount={maxDiscount}
          />
        )}

        <Comparison locale={locale} />
        <Faq />
        <p className="text-center text-xs text-muted-foreground">
          {t("pricing.noVat")} {t("pricing.placeholderNote")}
        </p>
      </main>
      <footer className="border-t py-6 text-center text-sm text-muted-foreground">
        Resovia · {t("pricing.footer")}
      </footer>
    </div>
  );
}

function PublicHeader() {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const setLocale = (loc: Locale) => {
    document.cookie = `locale=${loc}; path=/; max-age=31536000; samesite=lax`;
    router.refresh();
  };
  return (
    <header className="sticky top-0 z-10 border-b bg-background/90 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-3 px-4 lg:px-6">
        <Link href="/pricing" className="flex items-center gap-2 font-semibold tracking-tight">
          <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <svg
              viewBox="0 0 24 24"
              className="size-4.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              aria-hidden
            >
              <path d="M6 19V5h6.5a4 4 0 0 1 0 8H6m6.5 0L18 19" />
            </svg>
          </span>
          Resovia
        </Link>
        <div className="flex items-center gap-2">
          <div className="flex gap-1 rounded-lg bg-muted p-1 text-xs">
            {(["en", "bn"] as const).map((x) => (
              <button
                key={x}
                type="button"
                onClick={() => setLocale(x)}
                className={cn("rounded-md px-2 py-1", locale === x && "bg-card shadow-sm")}
              >
                {x === "en" ? "EN" : "বাং"}
              </button>
            ))}
          </div>
          <Button asChild variant="ghost" size="sm">
            <Link href="/sign-in">{t("pricing.nav.signIn")}</Link>
          </Button>
          <Button asChild size="sm">
            <Link href="/sign-up">{t("pricing.nav.getStarted")}</Link>
          </Button>
        </div>
      </div>
    </header>
  );
}

function Segmented<V extends string | number>({
  value,
  onChange,
  options,
  size = "default",
}: {
  value: V;
  onChange: (v: V) => void;
  options: { value: V; label: string; badge?: string | null }[];
  size?: "default" | "sm";
}) {
  return (
    <div
      className="inline-flex flex-wrap justify-center gap-1 rounded-xl border bg-card p-1 shadow-xs"
      role="radiogroup"
    >
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "flex items-center gap-1.5 rounded-lg font-medium transition-colors",
            size === "sm" ? "px-2.5 py-1 text-xs" : "px-4 py-1.5 text-sm",
            value === o.value
              ? "bg-primary text-primary-foreground"
              : "text-muted-foreground hover:bg-muted",
          )}
        >
          {o.label}
          {o.badge && (
            <span
              className={cn(
                "rounded-full px-1.5 py-0.5 text-[10px] font-semibold",
                value === o.value
                  ? "bg-primary-foreground/20"
                  : "bg-accent/15 text-accent-foreground",
              )}
            >
              {o.badge}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

function UnitsPicker({
  label,
  value,
  max,
  onChange,
  locale,
  icon,
  compact = false,
}: {
  label: string;
  value: number;
  max: number;
  onChange: (n: number) => void;
  locale: Locale;
  icon: React.ReactNode;
  compact?: boolean;
}) {
  const t = useT();
  return (
    <div
      className={cn(
        "flex w-full flex-wrap items-center gap-3 rounded-xl border bg-card px-4 py-2 shadow-xs",
        compact ? "max-w-sm" : "max-w-xl",
      )}
    >
      <span className="flex items-center gap-2 text-sm text-muted-foreground [&_svg]:size-4">
        {icon}
        {label}
      </span>
      <div className="flex items-center gap-1">
        <Button
          variant="outline"
          size="icon-sm"
          aria-label={t("pricing.decrease")}
          onClick={() => onChange(value - 1)}
        >
          <MinusIcon />
        </Button>
        <input
          aria-label={label}
          inputMode="numeric"
          className="tabular h-8 w-14 rounded-md border bg-background text-center text-sm font-semibold"
          value={num(value, locale)}
          onChange={(e) => {
            const digits = e.target.value
              .replace(/[০-৯]/g, (d) => String("০১২৩৪৫৬৭৮৯".indexOf(d)))
              .replace(/\D/g, "");
            onChange(Number(digits || "1"));
          }}
        />
        <Button
          variant="outline"
          size="icon-sm"
          aria-label={t("pricing.increase")}
          onClick={() => onChange(value + 1)}
        >
          <PlusIcon />
        </Button>
      </div>
      {!compact && (
        <input
          type="range"
          min={1}
          max={max}
          value={Math.min(value, max)}
          onChange={(e) => onChange(Number(e.target.value))}
          className="min-w-32 flex-1 accent-[var(--primary)]"
          aria-label={label}
        />
      )}
    </div>
  );
}

function featureLabelMap(locale: Locale) {
  return new Map(comparisonRows().map((r) => [r.feature as string, r.label[locale]]));
}

function PlanCard({
  plan,
  units,
  term,
  today,
  highlighted,
  locale,
  signUpHref,
  onSeeTotal,
}: {
  plan: PlanJson;
  units: number;
  term: TermMonths;
  today: string;
  highlighted: boolean;
  locale: Locale;
  signUpHref: string;
  onSeeTotal: () => void;
}) {
  const t = useT();
  const name = PLAN_LABELS[plan.code][locale];
  const labels = featureLabelMap(locale);
  const unitWord = t(`pricing.unitWord.${plan.unit}`);
  const custom = plan.pricePerUnitMonthPaisa === null;

  let features: string[] = [];
  let lead = t("pricing.includes");
  if (plan.code !== "custom") {
    const own = PLAN_FEATURES[plan.code as Exclude<PlanCode, "custom">];
    const prev = PREVIOUS[plan.code];
    const base = prev ? PLAN_FEATURES[prev] : null;
    features = [...own]
      .filter((f) => !base?.has(f))
      .filter((f) => !["dashboard", "settings", "help", "billing"].includes(f))
      .map((f) => labels.get(f) ?? f);
    if (prev) lead = t("pricing.everythingIn", { plan: PLAN_LABELS[prev][locale] });
  } else {
    features = t("pricing.customPoints").split("|");
  }

  const q = custom ? null : safeQuote(plan, units, term, today);
  const tooMany = !custom && plan.maxUnits !== null && units > plan.maxUnits;
  const discount = custom ? 0 : termDiscountBps(plan, term);
  const effectiveUnit = q ? Math.round((q.unitPricePaisa * (10_000 - discount)) / 10_000) : null;
  const launch = !custom && launchActive(plan, today) && plan.launchPricePerUnitMonthPaisa !== null;

  return (
    <div
      className={cn(
        "relative flex flex-col gap-4 rounded-2xl border bg-card p-5 shadow-xs",
        highlighted && "border-primary ring-2 ring-primary/20",
      )}
      data-plan={plan.code}
    >
      {highlighted && (
        <span className="absolute -top-3 left-5 flex items-center gap-1 rounded-full bg-primary px-2.5 py-0.5 text-xs font-semibold text-primary-foreground">
          <SparklesIcon className="size-3" /> {t("pricing.suggested")}
        </span>
      )}
      <div>
        <h3 className="text-lg font-semibold">{name}</h3>
        <p className="min-h-10 text-sm text-muted-foreground">
          {t(`pricing.tagline.${plan.code}` as "pricing.tagline.starter")}
        </p>
      </div>

      <div className="min-h-24">
        {custom ? (
          <p className="text-2xl font-semibold">{t("pricing.letsTalk")}</p>
        ) : (
          <>
            <p className="flex items-baseline gap-1">
              <span className="tabular text-3xl font-semibold">
                {effectiveUnit !== null ? taka(effectiveUnit, locale) : "—"}
              </span>
              <span className="text-sm text-muted-foreground">
                {t(`pricing.perUnitMonth.${plan.unit}`)}
              </span>
            </p>
            {launch && (
              <p className="text-xs text-muted-foreground">
                <span className="line-through">
                  {t("pricing.listWas", { price: taka(plan.pricePerUnitMonthPaisa!, locale) })}
                </span>{" "}
                · {t("pricing.launchUntil", { date: day(plan.launchEndsOn!, locale) })}
              </p>
            )}
            {q && (
              <p className="mt-1 text-sm">
                {t("pricing.monthlyFor", {
                  total: taka(Math.round(q.subscriptionPaisa / term), locale),
                  n: num(q.billedUnits, locale),
                  unit: unitWord,
                })}
              </p>
            )}
            {q && q.billedUnits > units && (
              <p className="text-xs text-muted-foreground">
                {t("pricing.minUnits", { n: num(plan.minUnits, locale) })}
              </p>
            )}
            {tooMany && (
              <p className="text-xs text-danger">
                {t("pricing.maxUnits", { n: num(plan.maxUnits!, locale), unit: unitWord })}
              </p>
            )}
          </>
        )}
      </div>

      {custom ? (
        <Button asChild variant="outline">
          <a href="mailto:hello@resovia.app">{t("pricing.talkToUs")}</a>
        </Button>
      ) : (
        <Button asChild variant={highlighted ? "default" : "outline"} disabled={tooMany}>
          <Link href={signUpHref} aria-disabled={tooMany}>
            {t("pricing.startWith", { plan: name })}
          </Link>
        </Button>
      )}

      {!custom && (
        <ul className="flex flex-col gap-1.5 text-sm">
          <li className="text-muted-foreground">
            {t("pricing.activation", {
              price: taka(
                launch && plan.launchActivationFeePaisa !== null
                  ? Math.min(plan.launchActivationFeePaisa, plan.activationFeePaisa)
                  : plan.activationFeePaisa,
                locale,
              ),
            })}
          </li>
          <li className="text-muted-foreground">
            {plan.bookingCommissionBps > 0
              ? t("pricing.commission", { pct: num(pct(plan.bookingCommissionBps), locale) })
              : t("pricing.noCommission")}
          </li>
        </ul>
      )}

      <div className="flex flex-1 flex-col gap-2 border-t pt-4">
        <p className="text-sm font-medium">{lead}</p>
        <ul className="flex flex-col gap-1.5 text-sm">
          {features.map((f) => (
            <li key={f} className="flex items-start gap-2">
              <CheckIcon className="mt-0.5 size-4 shrink-0 text-primary" />
              <span>{f}</span>
            </li>
          ))}
        </ul>
      </div>
      {!custom && (
        <button
          type="button"
          onClick={onSeeTotal}
          className="self-start text-sm font-medium text-primary hover:underline"
        >
          {t("pricing.seeTotal")}
        </button>
      )}
    </div>
  );
}

function TotalCost({
  plans,
  plan,
  onPlan,
  term,
  onTerm,
  units,
  onUnits,
  today,
  locale,
  onStart,
  sixDiscount,
  maxDiscount,
}: {
  plans: PlanJson[];
  plan: PlanJson;
  onPlan: (c: PlanCode) => void;
  term: TermMonths;
  onTerm: (m: TermMonths) => void;
  units: number;
  onUnits: (n: number) => void;
  today: string;
  locale: Locale;
  onStart: () => void;
  sixDiscount: number;
  maxDiscount: number;
}) {
  const t = useT();
  const [bookings, setBookings] = React.useState(100_000);
  const q = safeQuote(plan, units, term, today);
  const unitWord = t(`pricing.unitWord.${plan.unit}`);
  const commission = bookingCommission(bookings * 100, plan.bookingCommissionBps);
  return (
    <section
      id="total"
      className="mx-auto flex w-full max-w-4xl scroll-mt-20 flex-col gap-4 rounded-2xl border bg-card p-5 shadow-xs sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{t("pricing.calcTitle")}</h2>
          <p className="text-sm text-muted-foreground">{t("pricing.calcHint")}</p>
        </div>
        <Segmented
          size="sm"
          value={plan.code}
          onChange={onPlan}
          options={plans.map((p) => ({ value: p.code, label: PLAN_LABELS[p.code][locale] }))}
        />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Segmented
          size="sm"
          value={term}
          onChange={onTerm}
          options={TERMS.map((m) => ({
            value: m,
            label: t(`pricing.term.${m}` as "pricing.term.1"),
            badge: m === 1 ? null : `−${num(pct(m === 6 ? sixDiscount : maxDiscount), locale)}%`,
          }))}
        />
        <UnitsPicker
          compact
          label={t(plan.unit === "outlet" ? "pricing.outlets" : "pricing.rooms")}
          value={units}
          max={200}
          onChange={onUnits}
          locale={locale}
          icon={plan.unit === "outlet" ? <ChefHatIcon /> : <BedDoubleIcon />}
        />
      </div>
      <div className="grid gap-4 md:grid-cols-[1.3fr_1fr]">
        <div
          className="flex flex-col divide-y rounded-xl border bg-muted/30"
          data-testid="total-cost"
        >
          {q ? (
            <>
              <Row
                label={t("pricing.subscription")}
                hint={t("pricing.subscriptionDetail", {
                  n: num(q.billedUnits, locale),
                  unit: unitWord,
                  price: taka(q.unitPricePaisa, locale),
                  months: num(term, locale),
                })}
                value={taka(q.termGrossPaisa, locale)}
              />
              {q.termDiscountPaisa > 0 && (
                <Row
                  label={t("pricing.termDiscount", { months: num(term, locale) })}
                  value={`−${taka(q.termDiscountPaisa, locale)}`}
                  tone="success"
                />
              )}
              <Row
                label={t("pricing.activationLine")}
                value={taka(q.activationPaisa, locale)}
                strike={
                  q.listActivationPaisa > q.activationPaisa
                    ? taka(q.listActivationPaisa, locale)
                    : null
                }
              />
              <Row
                label={t("pricing.firstBill")}
                hint={t("pricing.firstBillHint")}
                value={taka(q.firstBillPaisa, locale)}
                strong
                testId="first-bill"
              />
              <Row
                label={t("pricing.afterThat")}
                hint={`${t(`pricing.everyTerm.${term}` as "pricing.everyTerm.1")} · ${t("pricing.perMonthEffective", { price: taka(q.effectiveMonthlyPaisa, locale) })}`}
                value={taka(q.renewalPaisa, locale)}
                testId="after-that"
              />
            </>
          ) : (
            <p className="p-4 text-sm text-danger">
              {plan.maxUnits !== null
                ? t("pricing.maxUnits", { n: num(plan.maxUnits, locale), unit: unitWord })
                : "—"}
            </p>
          )}
        </div>
        <div className="flex flex-col gap-3 rounded-xl border p-4">
          <div>
            <p className="text-sm font-medium">{t("pricing.bookingFees")}</p>
            <p className="text-xs text-muted-foreground">{t("pricing.bookingFeesHint")}</p>
          </div>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {t("pricing.onlineBookings")}
            <input
              inputMode="numeric"
              className="tabular h-9 rounded-md border bg-background px-2 text-sm text-foreground"
              value={bookings}
              onChange={(e) => setBookings(Number(e.target.value.replace(/\D/g, "")) || 0)}
            />
          </label>
          <p className="text-sm">
            {plan.bookingCommissionBps > 0
              ? `${num(pct(plan.bookingCommissionBps), locale)}% · ${t("pricing.commissionPerMonth", { amount: taka(commission, locale) })}`
              : t("pricing.noCommission")}
          </p>
          <Button className="mt-auto" onClick={onStart} disabled={!q}>
            {t("pricing.startWith", { plan: PLAN_LABELS[plan.code][locale] })}
          </Button>
        </div>
      </div>
    </section>
  );
}

function Row({
  label,
  hint,
  value,
  strike,
  strong,
  tone,
  testId,
}: {
  label: string;
  hint?: string;
  value: string;
  strike?: string | null;
  strong?: boolean;
  tone?: "success";
  testId?: string;
}) {
  return (
    <div className="flex items-start justify-between gap-3 px-4 py-3" data-testid={testId}>
      <div>
        <p className={cn("text-sm", strong && "font-semibold")}>{label}</p>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>
      <p
        className={cn(
          "tabular text-right text-sm",
          strong && "text-lg font-semibold",
          tone === "success" && "text-success",
        )}
      >
        {strike && (
          <span className="mr-2 text-xs text-muted-foreground line-through">{strike}</span>
        )}
        {value}
      </p>
    </div>
  );
}

function Comparison({ locale }: { locale: Locale }) {
  const t = useT();
  const rows = comparisonRows();
  const cols: PlanCode[] = ["starter", "business", "ultra", "pos", "custom"];
  return (
    <section className="flex flex-col gap-4">
      <h2 className="text-center text-2xl font-semibold">{t("pricing.compareTitle")}</h2>
      <div className="overflow-x-auto rounded-2xl border bg-card shadow-xs">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="border-b bg-muted/40 text-left">
              <th className="px-4 py-3 font-medium">{t("pricing.feature")}</th>
              {cols.map((c) => (
                <th key={c} className="px-3 py-3 text-center font-medium">
                  {PLAN_LABELS[c][locale]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.feature} className="border-b last:border-0">
                <td className="px-4 py-2.5">{r.label[locale]}</td>
                {cols.map((c) => (
                  <td key={c} className="px-3 py-2.5 text-center">
                    {c === "custom" ? (
                      <span className="text-xs text-muted-foreground">{t("pricing.tailored")}</span>
                    ) : r.plans[c] ? (
                      <CheckIcon
                        className="mx-auto size-4 text-primary"
                        aria-label={t("pricing.included")}
                      />
                    ) : (
                      <span className="text-muted-foreground" aria-label={t("pricing.notIncluded")}>
                        —
                      </span>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Faq() {
  const t = useT();
  const items = [1, 2, 3, 4, 5, 6] as const;
  return (
    <section className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <h2 className="text-center text-2xl font-semibold">{t("pricing.faqTitle")}</h2>
      <div className="flex flex-col gap-2">
        {items.map((i) => (
          <details
            key={i}
            className="group rounded-xl border bg-card px-4 py-3 shadow-xs"
            open={i === 1}
          >
            <summary className="cursor-pointer list-none font-medium marker:hidden">
              <span className="flex items-center justify-between gap-3">
                {t(`pricing.faq.q${i}` as "pricing.faq.q1")}
                <PlusIcon className="size-4 shrink-0 transition-transform group-open:rotate-45" />
              </span>
            </summary>
            <p className="pt-2 text-sm text-muted-foreground">
              {t(`pricing.faq.a${i}` as "pricing.faq.a1")}
            </p>
          </details>
        ))}
      </div>
    </section>
  );
}
