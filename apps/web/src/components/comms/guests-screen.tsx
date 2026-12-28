import { formatTaka, Input, StatStrip, StatusChip } from "@resovia/ui";
import { CrownIcon, SearchIcon } from "lucide-react";
import Link from "next/link";
import type { T } from "@/i18n";
import { FilterPills } from "./filter-pills";
import { fmtDate } from "./format";
import type { GuestList } from "./types";

const FILTERS = ["all", "in_house", "upcoming", "returning", "vip"] as const;

/** Guests tab: search, filters, and one row per guest with stays and spend. */
export function GuestsScreen({
  data,
  q,
  filter,
  t,
  locale,
}: {
  data: GuestList;
  q: string;
  filter: string;
  t: T;
  locale: "en" | "bn";
}) {
  const bangla = locale === "bn";
  const href = (f: string) => `/guests/guests?filter=${f}${q ? `&q=${encodeURIComponent(q)}` : ""}`;
  return (
    <div className="flex flex-col gap-5">
      <StatStrip
        items={[
          { label: t("guestsChat.stats.guests"), value: String(data.totals.guests) },
          { label: t("guestsChat.stats.returning"), value: String(data.totals.returning) },
          { label: t("guestsChat.stats.vip"), value: String(data.totals.vip) },
        ]}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <FilterPills
          active={filter}
          hrefFor={href}
          options={FILTERS.map((f) => ({ value: f, label: t(`guestsChat.filter.${f}`) }))}
        />
        <form className="relative w-full sm:w-72" action="/guests/guests">
          <input type="hidden" name="filter" value={filter} />
          <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            name="q"
            defaultValue={q}
            placeholder={t("guestsChat.search")}
            className="pl-9"
            aria-label={t("guestsChat.search")}
          />
        </form>
      </div>
      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead className="border-b text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-4 py-2.5 font-medium">{t("guestsChat.col.guest")}</th>
              <th className="px-4 py-2.5 font-medium">{t("guestsChat.col.contact")}</th>
              <th className="px-4 py-2.5 text-right font-medium">{t("guestsChat.col.stays")}</th>
              <th className="px-4 py-2.5 text-right font-medium">{t("guestsChat.col.nights")}</th>
              <th className="px-4 py-2.5 text-right font-medium">{t("guestsChat.col.spent")}</th>
              <th className="px-4 py-2.5 font-medium">{t("guestsChat.col.lastStay")}</th>
              <th className="px-4 py-2.5 font-medium">{t("guestsChat.col.rating")}</th>
            </tr>
          </thead>
          <tbody>
            {data.items.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center text-muted-foreground">
                  {t("guestsChat.empty")}
                </td>
              </tr>
            )}
            {data.items.map((g) => (
              <tr key={g.id} className="border-b last:border-0 hover:bg-muted/40">
                <td className="px-4 py-2.5">
                  <Link
                    href={`/guests/profile/${g.id}`}
                    className="flex items-center gap-2 font-medium hover:underline"
                  >
                    {g.fullName}
                    {g.isVip && (
                      <StatusChip tone="accent" icon={<CrownIcon />}>
                        VIP
                      </StatusChip>
                    )}
                    {g.inHouse && <StatusChip tone="success">{t("guestsChat.inHouse")}</StatusChip>}
                  </Link>
                </td>
                <td className="px-4 py-2.5 text-muted-foreground">
                  <div>{g.phone ?? "—"}</div>
                  {g.email && <div className="text-xs">{g.email}</div>}
                </td>
                <td className="tabular px-4 py-2.5 text-right">{g.stays}</td>
                <td className="tabular px-4 py-2.5 text-right">{g.nights}</td>
                <td className="tabular px-4 py-2.5 text-right">
                  {formatTaka(g.spent, { bangla })}
                </td>
                <td className="px-4 py-2.5 whitespace-nowrap">
                  {g.upcoming ? (
                    <span className="text-info">
                      {t("guestsChat.arrives", { date: fmtDate(g.upcoming, locale) })}
                    </span>
                  ) : g.lastStay ? (
                    fmtDate(g.lastStay, locale)
                  ) : (
                    "—"
                  )}
                </td>
                <td className="px-4 py-2.5">{g.rating !== null ? `★ ${g.rating}` : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
