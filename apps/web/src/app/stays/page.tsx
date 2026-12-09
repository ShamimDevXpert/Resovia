import { NativeSelect } from "@resovia/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { StaysChrome } from "@/components/stays/chrome";
import { ResultCard } from "@/components/stays/result-card";
import { SearchForm } from "@/components/stays/search-form";
import type { SearchResponse } from "@/components/stays/types";
import { getT } from "@/i18n/server";
import { apiFetch } from "@/lib/api-server";
import { date, guestSignedIn, num, stayQuery } from "./data";

type Props = { searchParams: Promise<Record<string, string | undefined>> };

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT();
  return { title: t("stays.metaTitle"), description: t("stays.metaDescription") };
}

const SORTS = ["recommended", "price_low", "price_high", "rating"] as const;

/** resovia.app/stays: search every listed property by city, area or name. */
export default async function StaysSearchPage({ searchParams }: Props) {
  const sp = await searchParams;
  const { t, locale } = await getT();
  const checkIn = date(sp.checkIn);
  const checkOut = date(sp.checkOut);
  const stay = {
    q: sp.q?.slice(0, 80) ?? "",
    checkIn,
    checkOut: checkIn && checkOut && checkOut > checkIn ? checkOut : undefined,
    adults: num(sp.adults, 1, 20, 2),
    children: num(sp.children, 0, 10, 0),
  };
  const sort = SORTS.find((s) => s === sp.sort) ?? "recommended";
  const [{ data }, signedIn] = await Promise.all([
    apiFetch<SearchResponse>(
      `/marketplace/search?${stayQuery({ ...stay, checkIn: stay.checkOut ? stay.checkIn : undefined, sort })}`,
    ),
    guestSignedIn(),
  ]);
  const cardQuery = stay.checkOut
    ? stayQuery({
        checkIn: stay.checkIn,
        checkOut: stay.checkOut,
        adults: stay.adults,
        children: stay.children,
      })
    : "";
  const searched = Boolean(stay.q || stay.checkOut);

  return (
    <StaysChrome t={t} signedIn={signedIn}>
      <section className="bg-gradient-to-b from-primary/10 to-transparent">
        <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-10">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight">{t("stays.heroTitle")}</h1>
            <p className="mt-1 text-muted-foreground">{t("stays.heroText")}</p>
          </div>
          <SearchForm t={t} values={stay} />
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted-foreground">{t("stays.popular")}:</span>
            {data.destinations.map((d) => (
              <Link
                key={d.key}
                href={`/stays?${stayQuery({ ...stay, q: d.en })}`}
                className="rounded-full border bg-card px-3 py-1 hover:border-primary"
              >
                {locale === "bn" ? d.bn : d.en}
                {d.count ? <span className="ml-1 text-muted-foreground">· {d.count}</span> : null}
              </Link>
            ))}
          </div>
        </div>
      </section>
      <section className="mx-auto max-w-6xl px-4 pb-12">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold" data-testid="stays-count">
            {stay.q
              ? t("stays.resultsIn", { count: data.total, place: stay.q })
              : t("stays.results", { count: data.total })}
          </h2>
          <form action="/stays" method="get" className="flex items-center gap-2 text-sm">
            {Object.entries({ ...stay, checkIn: stay.checkOut ? stay.checkIn : undefined }).map(
              ([k, v]) =>
                v !== undefined && v !== "" ? (
                  <input key={k} type="hidden" name={k} value={String(v)} />
                ) : null,
            )}
            <label htmlFor="sort" className="text-muted-foreground">
              {t("stays.sort")}
            </label>
            <NativeSelect id="sort" name="sort" defaultValue={sort} className="w-auto">
              {SORTS.map((s) => (
                <option key={s} value={s}>
                  {t(`stays.sorts.${s}`)}
                </option>
              ))}
            </NativeSelect>
            <button
              type="submit"
              className="rounded-md border bg-card px-3 py-1.5 hover:border-primary"
            >
              {t("stays.search")}
            </button>
          </form>
        </div>
        {data.items.length === 0 ? (
          <p className="rounded-[var(--radius)] border bg-card p-8 text-center text-muted-foreground">
            {searched ? t("stays.noResults") : t("stays.noResults")}
          </p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {data.items.map((item) => (
              <ResultCard key={item.slug} item={item} t={t} locale={locale} query={cardQuery} />
            ))}
          </div>
        )}
      </section>
    </StaysChrome>
  );
}
