import { formatTaka } from "@resovia/ui";
import { MapPinIcon, StarIcon } from "lucide-react";
import Link from "next/link";
import type { Locale, T } from "@/i18n";
import type { SearchItem } from "./types";

const pick = (l: { en: string; bn: string }, locale: Locale) => l[locale] || l.en || l.bn;

export function ResultCard({
  item,
  t,
  locale,
  query,
}: {
  item: SearchItem;
  t: T;
  locale: Locale;
  query: string;
}) {
  const taka = (p: number) => formatTaka(p, { bangla: locale === "bn" });
  return (
    <Link
      href={`/stays/${item.slug}${query ? `?${query}` : ""}`}
      className="group flex flex-col overflow-hidden rounded-[var(--radius)] border bg-card shadow-sm transition hover:shadow-md"
      data-testid="stay-card"
    >
      <div className="aspect-[4/3] bg-muted">
        {item.cover ? (
          // Property photos are https links the owner saved on their website.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={item.cover} alt="" className="size-full object-cover" loading="lazy" />
        ) : (
          <div className="flex size-full items-center justify-center bg-gradient-to-br from-primary/15 to-accent/20 text-3xl font-semibold text-primary/60">
            {item.name.slice(0, 1)}
          </div>
        )}
      </div>
      <div className="flex flex-1 flex-col gap-1 p-4">
        <div className="flex items-start justify-between gap-2">
          <h3 className="font-semibold leading-snug group-hover:underline">{item.name}</h3>
          <span className="flex shrink-0 items-center gap-1 text-sm">
            {item.rating !== null && item.reviewCount > 0 ? (
              <>
                <StarIcon className="size-4 fill-accent text-accent" aria-hidden />
                {item.rating.toFixed(1)}
                <span className="text-muted-foreground">({item.reviewCount})</span>
              </>
            ) : (
              <span className="text-muted-foreground">{t("stays.noReviews")}</span>
            )}
          </span>
        </div>
        <p className="flex items-center gap-1 text-sm text-muted-foreground">
          <MapPinIcon className="size-3.5" aria-hidden />
          {[item.area, item.city].filter(Boolean).join(", ")}
        </p>
        {pick(item.tagline, locale) ? (
          <p className="line-clamp-2 text-sm text-muted-foreground">{pick(item.tagline, locale)}</p>
        ) : null}
        <div className="mt-auto pt-3 text-right">
          {item.nights && item.stayPrice !== null && item.available ? (
            <p className="font-semibold">
              {t("stays.forNights", { price: taka(item.stayPrice), nights: item.nights })}
            </p>
          ) : item.nights ? (
            <p className="text-sm text-danger">{t("stays.soldOut")}</p>
          ) : item.fromPrice !== null ? (
            <p className="font-semibold">
              {t("stays.from", { price: taka(item.fromPrice) })}{" "}
              <span className="text-sm font-normal text-muted-foreground">
                {t("stays.perNight")}
              </span>
            </p>
          ) : null}
        </div>
      </div>
    </Link>
  );
}
