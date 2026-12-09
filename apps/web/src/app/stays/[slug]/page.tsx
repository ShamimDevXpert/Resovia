import { formatTaka } from "@resovia/ui";
import { MapPinIcon, StarIcon } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BookingPanel } from "@/components/stays/booking-panel";
import { StaysChrome } from "@/components/stays/chrome";
import { SearchForm } from "@/components/stays/search-form";
import type { PropertyResponse } from "@/components/stays/types";
import type { Locale } from "@/i18n";
import { getT } from "@/i18n/server";
import { apiFetch } from "@/lib/api-server";
import { date, guestSignedIn, num, stayQuery } from "../data";

type Props = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
};

const pick = (l: { en: string; bn: string }, locale: Locale) => l[locale] || l.en || l.bn;

async function load(slug: string, sp: Record<string, string | undefined>) {
  if (!/^[a-z0-9-]{3,40}$/i.test(slug)) notFound();
  const checkIn = date(sp.checkIn);
  const checkOut = date(sp.checkOut);
  const stay = {
    checkIn,
    checkOut: checkIn && checkOut && checkOut > checkIn ? checkOut : undefined,
    adults: num(sp.adults, 1, 20, 2),
    children: num(sp.children, 0, 10, 0),
  };
  const q = stay.checkOut ? stayQuery(stay) : "";
  const { status, data } = await apiFetch<PropertyResponse>(
    `/marketplace/properties/${slug.toLowerCase()}${q ? `?${q}` : ""}`,
  );
  if (status === 404) notFound();
  if (status !== 200) throw new Error(`marketplace property ${status}`);
  return { data, stay };
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { data } = await load((await params).slug, await searchParams);
  const { locale } = await getT();
  return {
    title: `${data.property.name} · ${[data.property.area, data.property.city].filter(Boolean).join(", ")}`,
    description: pick(data.content.tagline, locale) || undefined,
  };
}

/** A property on the marketplace: photos, rooms with live prices, reviews and booking. */
export default async function StayPropertyPage({ params, searchParams }: Props) {
  const { slug } = await params;
  const [{ data, stay }, signedIn, { t, locale }] = await Promise.all([
    load(slug, await searchParams),
    guestSignedIn(),
    getT(),
  ]);
  const taka = (p: number) => formatTaka(p, { bangla: locale === "bn" });
  const photos = [data.content.heroImageUrl, ...data.content.gallery]
    .filter((x): x is string => !!x)
    .slice(0, 5);
  const summary = data.reviews.summary;

  return (
    <StaysChrome t={t} signedIn={signedIn}>
      <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight" data-testid="stay-name">
              {data.property.name}
            </h1>
            <p className="flex items-center gap-1 text-sm text-muted-foreground">
              <MapPinIcon className="size-4" aria-hidden />
              {[data.property.address, data.property.area, data.property.city]
                .filter(
                  (part, i, all): part is string =>
                    // Skip area/city when the street address already names them.
                    Boolean(part) &&
                    (i === 0 || !all[0]?.toLowerCase().includes(part!.toLowerCase())),
                )
                .join(", ")}
            </p>
          </div>
          {summary?.count && summary.average !== null ? (
            <p className="flex items-center gap-1">
              <StarIcon className="size-5 fill-accent text-accent" aria-hidden />
              <span className="font-semibold">{summary.average.toFixed(1)}</span>
              <span className="text-sm text-muted-foreground">
                {t("stays.reviews", { count: summary.count })}
              </span>
            </p>
          ) : null}
        </div>

        {photos.length ? (
          <div className="grid h-72 grid-cols-4 grid-rows-2 gap-2 overflow-hidden rounded-[var(--radius)]">
            {photos.map((src, i) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                key={src}
                src={src}
                alt=""
                className={
                  i === 0
                    ? "col-span-2 row-span-2 size-full object-cover"
                    : "size-full object-cover"
                }
              />
            ))}
          </div>
        ) : null}

        <div className="grid gap-6 lg:grid-cols-[1fr_420px]">
          <div className="flex flex-col gap-6">
            {pick(data.content.tagline, locale) ? (
              <p className="text-lg">{pick(data.content.tagline, locale)}</p>
            ) : null}
            {data.content.sections
              .filter((s) => s.kind === "about")
              .map((s) => (
                <section key={s.kind} className="rounded-[var(--radius)] border bg-card p-5">
                  <h2 className="mb-2 font-semibold">
                    {pick(s.title, locale) || t("stays.aboutPlace")}
                  </h2>
                  <p className="whitespace-pre-line text-sm text-muted-foreground">
                    {pick(s.text, locale)}
                  </p>
                </section>
              ))}
            <section className="rounded-[var(--radius)] border bg-card p-5">
              <h2 className="mb-3 font-semibold">{t("stays.rooms")}</h2>
              <ul className="grid gap-3">
                {data.rooms.map((r) => (
                  <li
                    key={r.id}
                    className="flex items-start justify-between gap-3 border-b pb-3 last:border-0 last:pb-0"
                  >
                    <div>
                      <p className="font-medium">{r.name}</p>
                      <p className="text-sm text-muted-foreground">
                        {t("stays.sleeps", { n: r.maxOccupancy })}
                        {r.amenities.length ? ` · ${r.amenities.slice(0, 4).join(", ")}` : ""}
                      </p>
                      {pick(r.description, locale) ? (
                        <p className="mt-1 text-sm text-muted-foreground">
                          {pick(r.description, locale)}
                        </p>
                      ) : null}
                    </div>
                    {r.fromPrice !== null ? (
                      <p className="shrink-0 text-sm">
                        {t("stays.from", { price: taka(r.fromPrice) })}{" "}
                        <span className="text-muted-foreground">{t("stays.perNight")}</span>
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
            {data.content.amenities.length ? (
              <section className="rounded-[var(--radius)] border bg-card p-5">
                <h2 className="mb-2 font-semibold">{t("stays.amenities")}</h2>
                <ul className="flex flex-wrap gap-2 text-sm">
                  {data.content.amenities.map((a) => (
                    <li key={a} className="rounded-full bg-muted px-3 py-1">
                      {a}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            <section className="rounded-[var(--radius)] border bg-card p-5">
              <h2 className="mb-3 font-semibold">{t("stays.guestReviews")}</h2>
              {data.reviews.items.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("stays.noReviews")}</p>
              ) : (
                <ul className="grid gap-4">
                  {data.reviews.items.map((r) => (
                    <li key={r.id} className="text-sm">
                      <p className="flex items-center gap-2 font-medium">
                        {r.author}
                        <span className="flex text-accent" aria-label={`${r.rating}/5`}>
                          {"★".repeat(r.rating)}
                          <span className="text-muted-foreground/40">
                            {"★".repeat(5 - r.rating)}
                          </span>
                        </span>
                      </p>
                      {r.comment ? <p className="text-muted-foreground">{r.comment}</p> : null}
                      {r.reply ? (
                        <p className="mt-1 border-l-2 pl-3 text-muted-foreground">{r.reply}</p>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          <aside className="flex flex-col gap-4 lg:sticky lg:top-20 lg:self-start">
            <SearchForm
              t={t}
              action={`/stays/${data.slug}`}
              values={{
                checkIn: stay.checkIn,
                checkOut: stay.checkOut,
                adults: stay.adults,
                children: stay.children,
              }}
              hideWhere
            />
            {data.availability ? (
              <BookingPanel data={data} signedIn={signedIn} />
            ) : (
              <p className="rounded-[var(--radius)] border bg-card p-4 text-sm text-muted-foreground">
                {t("stays.pickDates")}
              </p>
            )}
          </aside>
        </div>
      </div>
    </StaysChrome>
  );
}
