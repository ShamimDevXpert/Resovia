"use client";
import {
  PLAN_FEATURES,
  PLAN_LABELS,
  suggestPlan,
  type PlanCode,
  type PropertyType,
} from "@resovia/core";
import { comparisonRows } from "@resovia/core/billing";
import { Button, cn } from "@resovia/ui";
import {
  Building2Icon,
  CheckIcon,
  ChefHatIcon,
  HomeIcon,
  HotelIcon,
  PalmtreeIcon,
  PlusIcon,
  SparklesIcon,
  TentTreeIcon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import { BrandLogo } from "@/components/brand";
import { useLocale, useT } from "@/i18n/client";
import type { Locale } from "./format";

const TYPES: { type: PropertyType; icon: React.ReactNode }[] = [
  { type: "home", icon: <HomeIcon /> },
  { type: "guesthouse", icon: <TentTreeIcon /> },
  { type: "hotel", icon: <HotelIcon /> },
  { type: "resort", icon: <PalmtreeIcon /> },
  { type: "restaurant", icon: <ChefHatIcon /> },
  { type: "hotel_group", icon: <Building2Icon /> },
];

const ROOM_PLANS: PlanCode[] = ["starter", "business", "ultra", "custom"];

/** The plan below this one in the ladder, for "Everything in X, plus". */
const PREVIOUS: Partial<Record<PlanCode, Exclude<PlanCode, "custom">>> = {
  business: "starter",
  ultra: "business",
};

export function PricingPage() {
  const t = useT();
  const locale = useLocale();
  const [type, setType] = React.useState<PropertyType>("hotel");
  const suggested = suggestPlan(type);
  const shown: PlanCode[] = type === "restaurant" ? ["pos", "custom"] : ROOM_PLANS;

  return (
    <div className="min-h-dvh bg-background">
      <PublicHeader />
      <main className="mx-auto flex w-full max-w-6xl flex-col gap-14 px-4 pt-10 pb-20 lg:px-6">
        {/* Hero */}
        <section className="flex flex-col items-center gap-5 text-center">
          <h1 className="max-w-3xl text-3xl font-semibold tracking-tight text-balance sm:text-4xl">
            {t("pricing.heroTitle")}
          </h1>
          <p className="max-w-2xl text-muted-foreground text-balance">{t("pricing.heroSub")}</p>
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
                onClick={() => setType(x.type)}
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
              key={plan}
              plan={plan}
              highlighted={plan === suggested}
              locale={locale}
              signUpHref={`/sign-up?plan=${plan}&type=${type}`}
            />
          ))}
        </section>

        <Comparison locale={locale} />
        <Faq />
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
        <Link href="/" className="flex items-center">
          <BrandLogo />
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

function featureLabelMap(locale: Locale) {
  return new Map(comparisonRows().map((r) => [r.feature as string, r.label[locale]]));
}

function PlanCard({
  plan,
  highlighted,
  locale,
  signUpHref,
}: {
  plan: PlanCode;
  highlighted: boolean;
  locale: Locale;
  signUpHref: string;
}) {
  const t = useT();
  const name = PLAN_LABELS[plan][locale];
  const labels = featureLabelMap(locale);

  let features: string[];
  let lead = t("pricing.includes");
  if (plan !== "custom") {
    const own = PLAN_FEATURES[plan];
    const prev = PREVIOUS[plan];
    const base = prev ? PLAN_FEATURES[prev] : null;
    features = [...own]
      .filter((f) => !base?.has(f))
      .filter((f) => !["dashboard", "settings", "help", "billing"].includes(f))
      .map((f) => labels.get(f) ?? f);
    if (prev) lead = t("pricing.everythingIn", { plan: PLAN_LABELS[prev][locale] });
  } else {
    features = t("pricing.customPoints").split("|");
  }

  return (
    <div
      className={cn(
        "relative flex flex-col gap-4 rounded-2xl border bg-card p-5 shadow-xs",
        highlighted && "border-primary ring-2 ring-primary/20",
      )}
      data-plan={plan}
    >
      {highlighted && (
        <span className="absolute -top-3 left-5 flex items-center gap-1 rounded-full bg-primary px-2.5 py-0.5 text-xs font-semibold text-primary-foreground">
          <SparklesIcon className="size-3" /> {t("pricing.suggested")}
        </span>
      )}
      <div>
        <h3 className="text-lg font-semibold">{name}</h3>
        <p className="min-h-10 text-sm text-muted-foreground">
          {t(`pricing.tagline.${plan}` as "pricing.tagline.starter")}
        </p>
      </div>

      <Button asChild variant={highlighted ? "default" : "outline"}>
        {plan === "custom" ? (
          <Link href="/#demo">{t("pricing.talkToUs")}</Link>
        ) : (
          <Link href={signUpHref}>{t("pricing.startWith", { plan: name })}</Link>
        )}
      </Button>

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
  const items = [2, 3, 4, 6] as const;
  return (
    <section className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <h2 className="text-center text-2xl font-semibold">{t("pricing.faqTitle")}</h2>
      <div className="flex flex-col gap-2">
        {items.map((i) => (
          <details
            key={i}
            className="group rounded-xl border bg-card px-4 py-3 shadow-xs"
            open={i === 2}
          >
            <summary className="cursor-pointer list-none font-medium marker:hidden">
              <span className="flex items-center justify-between gap-3">
                {t(`pricing.faq.q${i}` as "pricing.faq.q2")}
                <PlusIcon className="size-4 shrink-0 transition-transform group-open:rotate-45" />
              </span>
            </summary>
            <p className="pt-2 text-sm text-muted-foreground">
              {t(`pricing.faq.a${i}` as "pricing.faq.a2")}
            </p>
          </details>
        ))}
      </div>
    </section>
  );
}
