import { formatBps } from "@resovia/core/night-audit";
import { StatCard, StatusChip, toBanglaDigits, type StatusTone } from "@resovia/ui";
import {
  AlertTriangle,
  ArrowRight,
  BedDouble,
  CircleCheck,
  LogIn,
  LogOut,
  TrendingUp,
  Users,
  Wallet,
} from "lucide-react";
import Link from "next/link";
import type { MessageKey, T } from "@/i18n";
import { taka } from "../cashbox/format";
import type { DashboardData } from "./types";

type Locale = "en" | "bn";

const BOOKING_TONE: Record<string, StatusTone> = {
  tentative: "warning",
  confirmed: "info",
  checked_in: "success",
};

/** Priority tone → chip tone. */
const PRIORITY_TONE: Record<string, StatusTone> = {
  danger: "danger",
  warning: "warning",
  info: "info",
};

export function DashboardToday({
  data,
  t,
  locale,
  canSeeMoney,
}: {
  data: DashboardData;
  t: T;
  locale: Locale;
  canSeeMoney: boolean;
}) {
  const num = (n: number) => (locale === "bn" ? toBanglaDigits(String(n)) : String(n));
  const tk = (p: number) => taka(p, locale);
  const h = data.hotel;
  const r = data.restaurant;

  return (
    <div className="flex flex-col gap-6" data-testid="dashboard">
      <Priorities data={data} t={t} num={num} />

      {(h || canSeeMoney) && (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
          {h && (
            <>
              <StatCard
                icon={<LogIn />}
                label={t("dashboard.cards.arrivals")}
                value={num(h.arrivals.expected)}
                hint={t("dashboard.cards.arrivalsHint", {
                  done: num(h.arrivals.done),
                  n: num(h.arrivals.expected),
                })}
              />
              <StatCard
                icon={<LogOut />}
                label={t("dashboard.cards.departures")}
                value={num(h.departures.expected)}
                hint={t("dashboard.cards.departuresHint", {
                  done: num(h.departures.done),
                  n: num(h.departures.expected),
                })}
              />
              <StatCard
                icon={<Users />}
                label={t("dashboard.cards.inHouse")}
                value={num(h.inHouse.bookings)}
                hint={t("dashboard.cards.inHouseHint", {
                  guests: num(h.inHouse.guests),
                  rooms: num(h.inHouse.roomsOccupied),
                })}
              />
              <StatCard
                icon={<BedDouble />}
                label={t("dashboard.cards.occupancy")}
                value={formatBps(h.tonight.occupancyBps, locale)}
                tone="primary"
                hint={t("dashboard.cards.occupancyHint", {
                  sold: num(h.tonight.sold),
                  available: num(h.tonight.available),
                })}
              />
            </>
          )}
          {canSeeMoney && (
            <StatCard
              icon={<TrendingUp />}
              label={t("dashboard.cards.revenue")}
              value={tk((h?.tonight.roomRevenuePaisa ?? 0) + (r?.salesPaisa ?? 0))}
              hint={
                <span data-testid="revenue-hint">
                  {t("dashboard.cards.revenueHint", {
                    rooms: tk(h?.tonight.roomRevenuePaisa ?? 0),
                    restaurant: tk(r?.salesPaisa ?? 0),
                  })}
                  {data.money && (
                    <>
                      <br />
                      <Wallet className="mr-1 inline size-3" aria-hidden />
                      {t("dashboard.cards.payments")}: {tk(data.money.paymentsTodayPaisa)}
                    </>
                  )}
                </span>
              }
            />
          )}
        </div>
      )}

      <div className="grid items-start gap-6 xl:grid-cols-3">
        {h && (
          <section
            className="rounded-2xl border bg-card xl:col-span-2"
            data-testid="arriving-today"
          >
            <header className="flex items-center justify-between border-b px-4 py-3">
              <h2 className="text-sm font-semibold">{t("dashboard.arriving.title")}</h2>
              <Link href="/bookings/table" className="text-sm text-primary hover:underline">
                {t("dashboard.arriving.all")}
              </Link>
            </header>
            {h.arriving.length === 0 ? (
              <p className="px-4 py-6 text-sm text-muted-foreground">
                {t("dashboard.arriving.empty")}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-left text-xs text-muted-foreground">
                    <tr>
                      <th className="px-4 py-2 font-medium">{t("dashboard.arriving.booking")}</th>
                      <th className="px-4 py-2 font-medium">{t("dashboard.arriving.guest")}</th>
                      <th className="px-4 py-2 font-medium">{t("dashboard.arriving.room")}</th>
                      <th className="px-4 py-2 font-medium">{t("dashboard.arriving.nights")}</th>
                      {canSeeMoney && (
                        <th className="px-4 py-2 text-right font-medium">
                          {t("dashboard.arriving.paid")}
                        </th>
                      )}
                      <th className="px-4 py-2 font-medium">{t("dashboard.arriving.status")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {h.arriving.map((a) => (
                      <tr key={a.id} className="border-t">
                        <td className="px-4 py-2">
                          <Link
                            href={`/bookings/${a.id}`}
                            className="font-mono text-primary hover:underline"
                          >
                            {a.code}
                          </Link>
                          <div className="text-xs text-muted-foreground">
                            {t(`bookings.source.${a.source}` as MessageKey)}
                          </div>
                        </td>
                        <td className="px-4 py-2">
                          <div className="font-medium">{a.guest}</div>
                          <div className="text-xs text-muted-foreground">
                            {t("dashboard.arriving.party", {
                              adults: num(a.adults),
                              children: num(a.children),
                            })}
                          </div>
                        </td>
                        <td className="px-4 py-2">
                          {a.rooms.length ? (
                            <div className="flex flex-wrap items-center gap-1">
                              <span className="font-medium">{a.rooms.join(", ")}</span>
                              {a.status !== "checked_in" && (
                                <StatusChip
                                  tone={a.roomsReady ? "success" : "warning"}
                                  dot
                                  variant="plain"
                                >
                                  {a.roomsReady
                                    ? t("dashboard.arriving.ready")
                                    : t("dashboard.arriving.notReady")}
                                </StatusChip>
                              )}
                            </div>
                          ) : (
                            <StatusChip tone="warning">{t("dashboard.arriving.noRoom")}</StatusChip>
                          )}
                          <div className="text-xs text-muted-foreground">
                            {a.roomTypes.join(", ")}
                          </div>
                        </td>
                        <td className="px-4 py-2 tabular-nums">{num(a.nights)}</td>
                        {canSeeMoney && (
                          <td className="px-4 py-2 text-right tabular-nums">
                            {tk(a.paidPaisa)}
                            <div className="text-xs text-muted-foreground">
                              / {tk(a.totalPaisa)}
                            </div>
                          </td>
                        )}
                        <td className="px-4 py-2">
                          <StatusChip tone={BOOKING_TONE[a.status] ?? "neutral"}>
                            {t(`bookings.status.${a.status}` as MessageKey)}
                          </StatusChip>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        <div className={h ? "flex flex-col gap-6" : "grid gap-6 xl:col-span-3 xl:grid-cols-2"}>
          {r && (
            <section className="rounded-2xl border bg-card p-4" data-testid="restaurant-today">
              <header className="mb-3 flex items-center justify-between">
                <h2 className="text-sm font-semibold">{t("dashboard.restaurant.title")}</h2>
                <Link href="/restaurant/pos" className="text-sm text-primary hover:underline">
                  {t("dashboard.restaurant.openPos")}
                </Link>
              </header>
              {r.outlets.length === 0 && (
                <p className="text-sm text-muted-foreground">{t("dashboard.restaurant.empty")}</p>
              )}
              <div className="flex flex-col divide-y">
                {r.outlets.map((o) => (
                  <div key={o.id} className="flex flex-col gap-1 py-2 text-sm">
                    <div className="flex items-baseline justify-between">
                      <span className="font-medium">{o.name}</span>
                      <span className="tabular-nums font-semibold">{tk(o.salesPaisa)}</span>
                    </div>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                      <span>
                        {t("dashboard.restaurant.orders")}: {num(o.orders)}
                      </span>
                      <span>
                        {t("dashboard.restaurant.open")}: {num(o.openOrders)}
                      </span>
                      {o.waitingApproval > 0 && (
                        <span className="text-warning">
                          {t("dashboard.restaurant.waiting")}: {num(o.waitingApproval)}
                        </span>
                      )}
                      <span>
                        {t("dashboard.restaurant.topItem")}:{" "}
                        {o.topItem ?? t("dashboard.restaurant.none")}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {h && (
            <section className="rounded-2xl border bg-card p-4" data-testid="booking-summary">
              <h2 className="mb-3 text-sm font-semibold">{t("dashboard.bookings.title")}</h2>
              <div className="grid grid-cols-3 gap-2 text-center">
                <Figure
                  label={t("dashboard.bookings.today")}
                  value={num(h.bookings.createdToday)}
                />
                <Figure
                  label={t("dashboard.bookings.week")}
                  value={num(h.bookings.createdThisWeek)}
                />
                <Figure
                  label={t("dashboard.bookings.website")}
                  value={num(h.bookings.websiteThisWeek)}
                />
              </div>
              <h3 className="mt-4 mb-2 text-xs font-medium text-muted-foreground">
                {t("dashboard.bookings.bySource")}
              </h3>
              {h.bookings.bySource.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {t("dashboard.bookings.noBookings")}
                </p>
              ) : (
                <SourceBars rows={h.bookings.bySource} t={t} num={num} />
              )}
              <p className="mt-4 rounded-lg bg-muted/60 p-3 text-xs text-muted-foreground">
                {t("dashboard.bookings.websiteNote")}{" "}
                <Link href="/website" className="text-primary hover:underline">
                  {t("dashboard.bookings.websiteLink")}
                </Link>
              </p>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

function Priorities({ data, t, num }: { data: DashboardData; t: T; num: (n: number) => string }) {
  return (
    <section className="rounded-2xl border bg-card p-4" data-testid="priorities">
      <h2 className="mb-3 text-sm font-semibold">{t("dashboard.priorities")}</h2>
      {data.priorities.length === 0 ? (
        <p className="flex items-center gap-2 text-sm text-success">
          <CircleCheck className="size-4" aria-hidden /> {t("dashboard.allClear")}
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {data.priorities.map((p) => (
            <li
              key={p.kind}
              className="flex items-center justify-between gap-3 text-sm"
              data-priority={p.kind}
            >
              <span className="flex items-center gap-2">
                <StatusChip
                  tone={PRIORITY_TONE[p.tone]}
                  icon={<AlertTriangle className="size-3" />}
                >
                  {num(p.count)}
                </StatusChip>
                {t(`dashboard.priority.${p.kind}` as MessageKey, {
                  n: num(p.count),
                  date: data.businessDate,
                })}
              </span>
              <Link
                href={p.href}
                className="flex shrink-0 items-center gap-1 text-primary hover:underline"
              >
                {t("dashboard.open")} <ArrowRight className="size-3" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border p-2">
      <div className="text-lg font-semibold tabular-nums">{value}</div>
      <div className="text-xs text-muted-foreground">{label}</div>
    </div>
  );
}

function SourceBars({
  rows,
  t,
  num,
}: {
  rows: { source: string; count: number }[];
  t: T;
  num: (n: number) => string;
}) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <div className="flex flex-col gap-2">
      {rows.map((r) => (
        <div key={r.source} className="flex items-center gap-3 text-sm">
          <span className="w-28 truncate text-muted-foreground">
            {t(`bookings.source.${r.source}` as MessageKey)}
          </span>
          <div className="h-2 flex-1 rounded-full bg-muted">
            <div
              className="h-2 rounded-full bg-primary"
              style={{ width: `${(r.count / max) * 100}%` }}
            />
          </div>
          <span className="w-8 text-right tabular-nums">{num(r.count)}</span>
        </div>
      ))}
    </div>
  );
}
