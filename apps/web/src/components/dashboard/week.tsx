import { formatBps } from "@resovia/core/night-audit";
import { EmptyState, toBanglaDigits } from "@resovia/ui";
import type { T } from "@/i18n";
import { businessDay, taka } from "../cashbox/format";
import type { DashboardData } from "./types";

/** The next seven nights: arrivals, departures and what is on the books. */
export function DashboardWeek({
  data,
  t,
  locale,
  canSeeMoney,
}: {
  data: DashboardData;
  t: T;
  locale: "en" | "bn";
  canSeeMoney: boolean;
}) {
  const h = data.hotel;
  if (!h) return <EmptyState title={t("dashboard.restaurantOnly")} />;
  const num = (n: number) => (locale === "bn" ? toBanglaDigits(String(n)) : String(n));
  return (
    <section className="rounded-2xl border bg-card" data-testid="dashboard-week">
      <h2 className="border-b px-4 py-3 text-sm font-semibold">{t("dashboard.week.title")}</h2>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-4 py-2 font-medium">{t("dashboard.week.date")}</th>
              <th className="px-4 py-2 text-right font-medium">{t("dashboard.week.arrivals")}</th>
              <th className="px-4 py-2 text-right font-medium">{t("dashboard.week.departures")}</th>
              <th className="px-4 py-2 text-right font-medium">{t("dashboard.week.sold")}</th>
              <th className="px-4 py-2 font-medium">{t("dashboard.week.occupancy")}</th>
              {canSeeMoney && (
                <th className="px-4 py-2 text-right font-medium">{t("dashboard.week.revenue")}</th>
              )}
            </tr>
          </thead>
          <tbody>
            {h.week.map((d) => (
              <tr key={d.date} className="border-t">
                <td className="px-4 py-2">{businessDay(d.date, locale)}</td>
                <td className="px-4 py-2 text-right tabular-nums">{num(d.arrivals)}</td>
                <td className="px-4 py-2 text-right tabular-nums">{num(d.departures)}</td>
                <td className="px-4 py-2 text-right tabular-nums">
                  {num(d.sold)} / {num(d.available)}
                </td>
                <td className="px-4 py-2">
                  <div className="flex items-center gap-2">
                    <div className="h-2 w-32 rounded-full bg-muted">
                      <div
                        className="h-2 rounded-full bg-primary"
                        style={{ width: `${Math.min(100, d.occupancyBps / 100)}%` }}
                      />
                    </div>
                    <span className="tabular-nums">{formatBps(d.occupancyBps, locale)}</span>
                  </div>
                </td>
                {canSeeMoney && (
                  <td className="px-4 py-2 text-right tabular-nums">
                    {taka(d.revenuePaisa, locale)}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
