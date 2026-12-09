"use client";
import { EmptyState, StatStrip, StatusChip } from "@resovia/ui";
import { ReceiptTextIcon } from "lucide-react";
import Link from "next/link";
import { useT } from "@/i18n/client";
import { businessDay, clock } from "../cashbox/format";
import {
  LiveDot,
  methodLabel,
  money,
  ORDER_TONE,
  orderStatusLabel,
  placeOf,
  TABLE_TONE,
  tableLabel,
  typeLabel,
  useL,
  useRestaurantLive,
} from "./shared";
import type { Overview } from "./types";

export function OverviewScreen({
  propertyId,
  data,
  outletQuery,
}: {
  propertyId: string;
  data: Overview;
  outletQuery: string;
}) {
  const t = useT();
  const l = useL();
  const connected = useRestaurantLive(propertyId);
  const { today, live } = data;
  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">
          {t("restaurant.overview.today", { date: businessDay(data.businessDate, l) })}
        </p>
        <LiveDot connected={connected} t={t} />
      </div>
      <StatStrip
        items={[
          { label: t("restaurant.overview.sales"), value: money(today.sales, l) },
          { label: t("restaurant.overview.orders"), value: String(today.orders) },
          { label: t("restaurant.overview.average"), value: money(today.averageTicket, l) },
          { label: t("restaurant.overview.openValue"), value: money(live.openValue, l) },
        ]}
      />
      <div className="grid gap-4 md:grid-cols-3">
        <Card title={t("restaurant.overview.floor")}>
          <Row label={t("restaurant.overview.openOrders")} value={live.openOrders} />
          <Row
            label={t("restaurant.overview.tablesInUse")}
            value={`${live.tablesInUse} / ${live.tablesOpen}`}
          />
          <Row
            label={t("restaurant.overview.needsApproval")}
            value={live.needsApproval}
            href={`/restaurant/pos${outletQuery}`}
            warn={live.needsApproval > 0}
          />
        </Card>
        <Card title={t("restaurant.overview.kitchen")}>
          <Row
            label={t("restaurant.overview.inKitchen")}
            value={live.inKitchen}
            href={`/restaurant/kitchen${outletQuery}`}
          />
          <Row
            label={t("restaurant.overview.readyToServe")}
            value={live.readyToServe}
            warn={live.readyToServe > 0}
          />
        </Card>
        <Card title={t("restaurant.overview.byMethod")}>
          {today.byMethod.length === 0 && (
            <p className="text-sm text-muted-foreground">{t("restaurant.overview.noSales")}</p>
          )}
          {today.byMethod.map((m) => (
            <Row key={m.method} label={methodLabel(m.method, l)} value={money(m.amount, l)} />
          ))}
          {today.byType.map((m) => (
            <Row
              key={m.type}
              label={typeLabel(m.type, l)}
              value={`${m.orders} · ${money(m.sales, l)}`}
              muted
            />
          ))}
        </Card>
      </div>
      <section className="flex flex-col gap-3">
        <h2 className="font-semibold">{t("restaurant.overview.recent")}</h2>
        {data.recent.length === 0 ? (
          <EmptyState icon={<ReceiptTextIcon />} title={t("restaurant.orders.none")} />
        ) : (
          <ul className="divide-y rounded-2xl border bg-card">
            {data.recent.map((o) => (
              <li key={o.id} className="flex items-center gap-3 px-4 py-3 text-sm">
                <span className="w-20 font-medium">{o.code}</span>
                <span className="flex-1">
                  {placeOf(o, t, l)}{" "}
                  <span className="text-muted-foreground">
                    · {clock(o.openedAt, data.timeZone, l)}
                  </span>
                </span>
                {o.state ? (
                  <StatusChip tone={TABLE_TONE[o.state]}>{tableLabel(o.state, l)}</StatusChip>
                ) : (
                  <StatusChip tone={ORDER_TONE[o.status]}>
                    {orderStatusLabel(o.status, l)}
                  </StatusChip>
                )}
                <span className="w-24 text-right tabular-nums">
                  {money(o.paidPaisa ?? o.totalPaisa, l)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2 rounded-2xl border bg-card p-4">
      <h2 className="mb-1 text-sm font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function Row({
  label,
  value,
  href,
  warn,
  muted,
}: {
  label: string;
  value: React.ReactNode;
  href?: string;
  warn?: boolean;
  muted?: boolean;
}) {
  const v = (
    <span className={warn ? "font-semibold text-warning" : "font-medium tabular-nums"}>
      {value}
    </span>
  );
  return (
    <div
      className={
        muted
          ? "flex justify-between text-xs text-muted-foreground"
          : "flex justify-between text-sm"
      }
    >
      <span className={muted ? "" : "text-muted-foreground"}>{label}</span>
      {href ? (
        <Link href={href} className="hover:underline">
          {v}
        </Link>
      ) : (
        v
      )}
    </div>
  );
}
