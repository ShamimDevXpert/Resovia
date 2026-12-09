"use client";
import { Button, Input, StatStrip } from "@resovia/ui";
import { useT } from "@/i18n/client";
import { businessDay } from "../cashbox/format";
import { methodLabel, money, typeLabel, useL } from "./shared";
import type { RestaurantReport } from "./types";

export function ReportsScreen({
  data,
  outletId,
}: {
  data: RestaurantReport;
  outletId: string | null;
}) {
  const t = useT();
  const l = useL();
  const max = Math.max(1, ...data.byDay.map((d) => d.sales));
  return (
    <div className="flex flex-col gap-6">
      <form className="flex flex-wrap items-end gap-3" action="/restaurant/reports">
        {outletId && <input type="hidden" name="outlet" value={outletId} />}
        <label className="flex flex-col gap-1 text-sm">
          {t("restaurant.reports.from")}
          <Input type="date" name="from" defaultValue={data.from} required />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          {t("restaurant.reports.to")}
          <Input type="date" name="to" defaultValue={data.to} required />
        </label>
        <Button type="submit" variant="outline">
          {t("restaurant.orders.apply")}
        </Button>
      </form>
      <StatStrip
        items={[
          { label: t("restaurant.overview.sales"), value: money(data.sales, l) },
          { label: t("restaurant.overview.orders"), value: String(data.orders) },
          { label: t("restaurant.overview.average"), value: money(data.averageTicket, l) },
          { label: t("restaurant.reports.covers"), value: String(data.covers) },
        ]}
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title={t("restaurant.reports.breakdown")}>
          <Line label={t("restaurant.reports.net")} value={money(data.net, l)} />
          <Line label={t("restaurant.reports.discounts")} value={money(data.discounts, l)} />
          <Line
            label={t("restaurant.reports.serviceCharge")}
            value={money(data.serviceCharge, l)}
          />
          <Line label={t("restaurant.reports.vat")} value={money(data.vat, l)} />
          <Line label={t("restaurant.settle.rounding")} value={money(data.rounding, l)} />
          <Line label={t("restaurant.overview.sales")} value={money(data.sales, l)} strong />
        </Panel>
        <Panel title={t("restaurant.overview.byMethod")}>
          {data.byMethod.map((m) => (
            <Line
              key={m.method}
              label={`${methodLabel(m.method, l)} (${m.orders})`}
              value={money(m.amount, l)}
            />
          ))}
          {data.byType.map((m) => (
            <Line
              key={m.type}
              label={`${typeLabel(m.type, l)} (${m.orders})`}
              value={money(m.sales, l)}
            />
          ))}
          {data.byMethod.length === 0 && <Empty />}
        </Panel>
        <Panel title={t("restaurant.reports.byDay")}>
          {data.byDay.length === 0 && <Empty />}
          {data.byDay.map((d) => (
            <div key={d.date} className="flex items-center gap-3 text-sm">
              <span className="w-28 text-muted-foreground">{businessDay(d.date, l)}</span>
              <div className="h-2 flex-1 rounded-full bg-muted">
                <div
                  className="h-2 rounded-full bg-primary"
                  style={{ width: `${(d.sales / max) * 100}%` }}
                />
              </div>
              <span className="w-24 text-right tabular-nums">{money(d.sales, l)}</span>
            </div>
          ))}
        </Panel>
        <Panel title={t("restaurant.reports.topItems")}>
          {data.topItems.length === 0 && <Empty />}
          {data.topItems.map((i) => (
            <Line key={i.name} label={`${i.quantity}× ${i.name}`} value={money(i.sales, l)} />
          ))}
        </Panel>
        <Panel title={t("restaurant.reports.voids")}>
          <Line
            label={t("restaurant.reports.voidOrders", { n: data.voids.orders })}
            value={money(data.voids.orderValue, l)}
          />
          <Line
            label={t("restaurant.reports.voidItems", { n: data.voids.items })}
            value={money(data.voids.itemValue, l)}
          />
        </Panel>
      </div>
    </div>
  );
}

function Empty() {
  const t = useT();
  return <p className="text-sm text-muted-foreground">{t("restaurant.overview.noSales")}</p>;
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2 rounded-2xl border bg-card p-4">
      <h2 className="mb-1 text-sm font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function Line({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div
      className={
        strong
          ? "flex justify-between border-t pt-2 text-sm font-semibold"
          : "flex justify-between text-sm"
      }
    >
      <span className={strong ? "" : "text-muted-foreground"}>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}
