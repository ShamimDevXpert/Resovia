import { formatBps } from "@resovia/core/night-audit";
import type {
  CashboxReport,
  OccupancyReport,
  PaymentsReport,
  PosItemsReport,
  RevenueReport,
} from "@resovia/db";
import { StatCard, StatusChip, toBanglaDigits } from "@resovia/ui";
import Link from "next/link";
import type { MessageKey, T } from "@/i18n";
import { businessDay, dateTime, taka } from "../cashbox/format";

/*
 * Report bodies. Plain server components (no hooks) so the screen and the
 * print/PDF page render exactly the same tables.
 */

type Locale = "en" | "bn";
type Common = { t: T; locale: Locale };

const fmt = (locale: Locale) => ({
  num: (n: number) =>
    locale === "bn" ? toBanglaDigits(n.toLocaleString("en-IN")) : n.toLocaleString("en-IN"),
  tk: (p: number) => taka(p, locale),
  pct: (bps: number) => formatBps(bps, locale),
  day: (d: string) => businessDay(d, locale),
});

function Table({
  head,
  rows,
  foot,
  testId,
}: {
  head: { label: string; right?: boolean }[];
  rows: React.ReactNode[][];
  foot?: React.ReactNode[];
  testId?: string;
}) {
  return (
    <div
      className="overflow-x-auto rounded-2xl border bg-card print:rounded-none print:border-0"
      data-testid={testId}
    >
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-muted-foreground">
          <tr>
            {head.map((h, i) => (
              <th key={i} className={`px-3 py-2 font-medium ${h.right ? "text-right" : ""}`}>
                {h.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-t">
              {r.map((c, j) => (
                <td
                  key={j}
                  className={`px-3 py-1.5 ${head[j]?.right ? "text-right tabular-nums" : ""}`}
                >
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {foot && (
          <tfoot>
            <tr className="border-t-2 font-semibold">
              {foot.map((c, j) => (
                <td
                  key={j}
                  className={`px-3 py-2 ${head[j]?.right ? "text-right tabular-nums" : ""}`}
                >
                  {c}
                </td>
              ))}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

function Empty({ t }: { t: T }) {
  return (
    <p className="rounded-2xl border bg-card p-6 text-sm text-muted-foreground">
      {t("reports.empty")}
    </p>
  );
}

function Stats({ items }: { items: { label: string; value: string; hint?: string }[] }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 print:grid-cols-4">
      {items.map((i) => (
        <StatCard key={i.label} label={i.label} value={i.value} hint={i.hint} />
      ))}
    </div>
  );
}

export function OccupancyView({ data, t, locale }: Common & { data: OccupancyReport }) {
  const f = fmt(locale);
  return (
    <div className="flex flex-col gap-4" data-testid="report-occupancy">
      <Stats
        items={[
          {
            label: t("reports.occupancy.occupancy"),
            value: f.pct(data.total.occupancyBps),
            hint: `${f.num(data.total.sold)} / ${f.num(data.total.available)}`,
          },
          { label: t("reports.occupancy.adr"), value: f.tk(data.total.adrPaisa) },
          { label: t("reports.occupancy.revpar"), value: f.tk(data.total.revparPaisa) },
          { label: t("reports.occupancy.revenue"), value: f.tk(data.total.revenue) },
        ]}
      />
      <h2 className="text-sm font-semibold">{t("reports.occupancy.byDay")}</h2>
      <Table
        testId="occupancy-days"
        head={[
          { label: t("reports.occupancy.date") },
          { label: t("reports.occupancy.available"), right: true },
          { label: t("reports.occupancy.sold"), right: true },
          { label: t("reports.occupancy.occupancy"), right: true },
          { label: t("reports.occupancy.revenue"), right: true },
          { label: t("reports.occupancy.adr"), right: true },
          { label: t("reports.occupancy.revpar"), right: true },
        ]}
        rows={data.days.map((d) => [
          f.day(d.date),
          f.num(d.available),
          f.num(d.sold),
          f.pct(d.occupancyBps),
          f.tk(d.revenue),
          f.tk(d.adrPaisa),
          f.tk(d.revparPaisa),
        ])}
        foot={[
          t("reports.total"),
          f.num(data.total.available),
          f.num(data.total.sold),
          f.pct(data.total.occupancyBps),
          f.tk(data.total.revenue),
          f.tk(data.total.adrPaisa),
          f.tk(data.total.revparPaisa),
        ]}
      />
      {data.byType.length > 0 && (
        <>
          <h2 className="text-sm font-semibold">{t("reports.occupancy.byType")}</h2>
          <Table
            head={[
              { label: t("reports.occupancy.type") },
              { label: t("reports.occupancy.nights"), right: true },
              { label: t("reports.occupancy.revenue"), right: true },
              { label: t("reports.occupancy.adr"), right: true },
            ]}
            rows={data.byType.map((r) => [
              r.name,
              f.num(r.nights),
              f.tk(r.revenue),
              f.tk(r.nights ? Math.round(r.revenue / r.nights) : 0),
            ])}
          />
        </>
      )}
      <p className="text-xs text-muted-foreground">{t("reports.occupancy.explain")}</p>
    </div>
  );
}

export function RevenueView({ data, t, locale }: Common & { data: RevenueReport }) {
  const f = fmt(locale);
  return (
    <div className="flex flex-col gap-4" data-testid="report-revenue">
      <Stats
        items={[
          { label: t("reports.revenue.rooms"), value: f.tk(data.roomRevenue) },
          { label: t("reports.revenue.extras"), value: f.tk(data.folioExtras) },
          {
            label: t("reports.revenue.restaurant"),
            value: f.tk(data.restaurant.sales),
            hint: `${f.num(data.restaurant.orders)}`,
          },
          {
            label: t("reports.revenue.vat"),
            value: f.tk(data.folioVat),
            hint: `${t("reports.revenue.serviceCharge")}: ${f.tk(data.folioServiceCharge)}`,
          },
        ]}
      />
      {data.bySource.length === 0 ? (
        <Empty t={t} />
      ) : (
        <Table
          testId="revenue-sources"
          head={[
            { label: t("reports.revenue.source") },
            { label: t("reports.revenue.bookings"), right: true },
            { label: t("reports.revenue.nights"), right: true },
            { label: t("reports.revenue.rooms"), right: true },
            { label: t("reports.revenue.adr"), right: true },
            { label: t("reports.revenue.share"), right: true },
          ]}
          rows={data.bySource.map((s) => [
            t(`bookings.source.${s.source}` as MessageKey),
            f.num(s.bookings),
            f.num(s.nights),
            f.tk(s.revenue),
            f.tk(s.adrPaisa),
            f.pct(s.shareBps),
          ])}
          foot={[
            t("reports.total"),
            "",
            f.num(data.bySource.reduce((a, s) => a + s.nights, 0)),
            f.tk(data.roomRevenue),
            "",
            "",
          ]}
        />
      )}
    </div>
  );
}

export function PaymentsView({ data, t, locale }: Common & { data: PaymentsReport }) {
  const f = fmt(locale);
  const max = Math.max(1, ...data.byDay.map((d) => Math.abs(d.amount)));
  return (
    <div className="flex flex-col gap-4" data-testid="report-payments">
      {data.methods.length === 0 ? (
        <Empty t={t} />
      ) : (
        <Table
          testId="payment-methods"
          head={[
            { label: t("reports.payments.method") },
            { label: t("reports.payments.count"), right: true },
            { label: t("reports.payments.received"), right: true },
            { label: t("reports.payments.refunded"), right: true },
            { label: t("reports.payments.frontDesk"), right: true },
            { label: t("reports.payments.restaurant"), right: true },
            { label: t("reports.payments.net"), right: true },
          ]}
          rows={data.methods.map((m) => [
            t(`bookings.method.${m.method}` as MessageKey),
            f.num(m.count),
            f.tk(m.received),
            f.tk(m.refunded),
            f.tk(m.frontDesk),
            f.tk(m.restaurant),
            f.tk(m.net),
          ])}
          foot={[t("reports.total"), "", "", "", "", "", f.tk(data.total)]}
        />
      )}
      {data.byDay.length > 0 && (
        <section className="flex flex-col gap-2 rounded-2xl border bg-card p-4 print:break-inside-avoid">
          <h2 className="text-sm font-semibold">{t("reports.payments.byDay")}</h2>
          {data.byDay.map((d) => (
            <div key={d.date} className="flex items-center gap-3 text-sm">
              <span className="w-28 text-muted-foreground">{f.day(d.date)}</span>
              <div className="h-2 flex-1 rounded-full bg-muted">
                <div
                  className="h-2 rounded-full bg-primary"
                  style={{ width: `${(Math.abs(d.amount) / max) * 100}%` }}
                />
              </div>
              <span className="w-28 text-right tabular-nums">{f.tk(d.amount)}</span>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

export function CashboxView({ data, t, locale }: Common & { data: CashboxReport }) {
  const f = fmt(locale);
  return (
    <div className="flex flex-col gap-4" data-testid="report-cashbox">
      <Stats
        items={[
          {
            label: t("reports.cashbox.days"),
            value: f.num(data.totals.days),
            hint: data.totals.open
              ? `${t("reports.cashbox.stillOpen")}: ${f.num(data.totals.open)}`
              : undefined,
          },
          { label: t("reports.cashbox.in"), value: f.tk(data.totals.cashIn) },
          { label: t("reports.cashbox.out"), value: f.tk(data.totals.cashOut) },
          {
            label: t("reports.cashbox.totalVariance"),
            value: f.tk(data.totals.variance),
            hint: `${t("reports.cashbox.short")}: ${f.num(data.totals.shortDays)}`,
          },
        ]}
      />
      {data.sessions.length === 0 ? (
        <Empty t={t} />
      ) : (
        <Table
          testId="cashbox-sessions"
          head={[
            { label: t("reports.cashbox.date") },
            { label: t("reports.cashbox.cashbox") },
            { label: t("reports.cashbox.status") },
            { label: t("reports.cashbox.opening"), right: true },
            { label: t("reports.cashbox.in"), right: true },
            { label: t("reports.cashbox.out"), right: true },
            { label: t("reports.cashbox.expected"), right: true },
            { label: t("reports.cashbox.counted"), right: true },
            { label: t("reports.cashbox.variance"), right: true },
            { label: t("reports.cashbox.people") },
          ]}
          rows={data.sessions.map((s) => [
            f.day(s.businessDate),
            s.cashbox,
            <StatusChip key="s" tone={s.status === "open" ? "warning" : "success"}>
              {s.status === "open" ? t("reports.cashbox.open") : t("reports.cashbox.closed")}
            </StatusChip>,
            f.tk(s.openingFloat),
            f.tk(s.cashIn),
            f.tk(s.cashOut),
            f.tk(s.expected),
            s.counted === null ? "–" : f.tk(s.counted),
            s.variance === null ? (
              "–"
            ) : (
              <span
                key="v"
                className={s.variance < 0 ? "text-danger" : s.variance > 0 ? "text-warning" : ""}
              >
                {f.tk(s.variance)}
              </span>
            ),
            <span key="p" className="text-xs">
              {s.openedBy}
              {s.closedBy ? ` / ${s.closedBy}` : ""}
              {s.closedAt ? (
                <span className="block text-muted-foreground">
                  {dateTime(s.closedAt, data.timeZone, locale)}
                </span>
              ) : null}
            </span>,
          ])}
        />
      )}
    </div>
  );
}

export function PosItemsView({ data, t, locale }: Common & { data: PosItemsReport }) {
  const f = fmt(locale);
  return (
    <div className="flex flex-col gap-4" data-testid="report-pos-items">
      {data.outlets.length > 1 && (
        <div className="flex flex-wrap gap-2 text-sm print:hidden" data-testid="outlet-filter">
          {[{ id: null, name: t("reports.posItems.allOutlets") }, ...data.outlets].map((o) => (
            <Link
              key={o.id ?? "all"}
              href={`/reports/restaurant?from=${data.from}&to=${data.to}${o.id ? `&outlet=${o.id}` : ""}`}
              className={`rounded-full border px-3 py-1 ${data.outletId === o.id ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted"}`}
            >
              {o.name}
            </Link>
          ))}
        </div>
      )}
      <Stats
        items={[
          { label: t("reports.posItems.sales"), value: f.tk(data.totals.sales) },
          { label: t("reports.posItems.items"), value: f.num(data.totals.quantity) },
        ]}
      />
      {data.items.length === 0 ? (
        <Empty t={t} />
      ) : (
        <Table
          testId="pos-items"
          head={[
            { label: t("reports.posItems.item") },
            { label: t("reports.posItems.outlet") },
            { label: t("reports.posItems.category") },
            { label: t("reports.posItems.quantity"), right: true },
            { label: t("reports.posItems.orders"), right: true },
            { label: t("reports.posItems.sales"), right: true },
          ]}
          rows={data.items.map((i) => [
            locale === "bn" && i.nameBn ? i.nameBn : i.name,
            i.outlet,
            i.category ?? "–",
            f.num(i.quantity),
            f.num(i.orders),
            f.tk(i.sales),
          ])}
          foot={[
            t("reports.total"),
            "",
            "",
            f.num(data.totals.quantity),
            "",
            f.tk(data.totals.sales),
          ]}
        />
      )}
    </div>
  );
}
