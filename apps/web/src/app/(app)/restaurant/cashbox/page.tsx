import { Banner, Button, EmptyState, StatStrip, StatusChip } from "@resovia/ui";
import { WalletIcon } from "lucide-react";
import Link from "next/link";
import { businessDay, clock, taka } from "@/components/cashbox/format";
import type { CashboxToday } from "@/components/cashbox/types";
import { restaurantFrame } from "@/components/restaurant/frame";
import { getT } from "@/i18n/server";

type Props = { searchParams: Promise<{ outlet?: string }> };

/** The outlet's cash drawer at a glance; the drawer itself is run from the Cashbox module. */
export default async function RestaurantCashboxPage({ searchParams }: Props) {
  const frame = await restaurantFrame("cashbox", (await searchParams).outlet);
  if (frame.kind === "blocked") return frame.page;
  const { ctx, outlet } = frame;
  const { t, locale } = await getT();
  if (!ctx.can("cashbox:read"))
    return (
      <div className="flex flex-col gap-6">
        {frame.header}
        <EmptyState icon={<WalletIcon />} title={t("restaurant.cashbox.noAccess")} />
      </div>
    );
  const all = await ctx.load<CashboxToday>("/cashbox/today");
  const box = all.cashboxes.find((b) => b.outletId === outlet.id);
  if (!box)
    return (
      <div className="flex flex-col gap-6">
        {frame.header}
        <EmptyState icon={<WalletIcon />} title={t("restaurant.cashbox.none")} />
      </div>
    );
  const data = await ctx.load<CashboxToday>(`/cashbox/today?cashboxId=${box.id}`);
  const sales = data.movements.filter((m) => m.sourceType === "pos_order" && !m.reversedBy);
  const tz = ctx.property.timezone;
  return (
    <div className="flex flex-col gap-6">
      {frame.header}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h2 className="font-semibold">{box.name}</h2>
          {box.session ? (
            <StatusChip tone="success">
              {t("restaurant.cashbox.open", {
                date: businessDay(box.session.businessDate, locale),
              })}
            </StatusChip>
          ) : (
            <StatusChip tone="neutral">{t("restaurant.cashbox.closed")}</StatusChip>
          )}
        </div>
        <Button asChild variant="outline">
          <Link href={`/cashbox/today?box=${box.id}`}>{t("restaurant.cashbox.manage")}</Link>
        </Button>
      </div>
      {!box.session && <Banner>{t("restaurant.cashbox.closedHint")}</Banner>}
      {data.totals && (
        <StatStrip
          items={[
            { label: t("restaurant.cashbox.float"), value: taka(data.totals.floatPaisa, locale) },
            { label: t("restaurant.cashbox.in"), value: taka(data.totals.cashInPaisa, locale) },
            { label: t("restaurant.cashbox.out"), value: taka(data.totals.cashOutPaisa, locale) },
            {
              label: t("restaurant.cashbox.expected"),
              value: taka(data.totals.expectedPaisa, locale),
            },
          ]}
        />
      )}
      <section className="flex flex-col gap-3">
        <h2 className="font-semibold">{t("restaurant.cashbox.sales")}</h2>
        {sales.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("restaurant.cashbox.noSales")}</p>
        ) : (
          <ul className="divide-y rounded-2xl border bg-card">
            {sales.map((m) => (
              <li key={m.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                <span className="w-20 text-muted-foreground">{clock(m.createdAt, tz, locale)}</span>
                <span className="flex-1">{m.note ?? ""}</span>
                <span className="text-muted-foreground">{m.createdBy.name}</span>
                <span className="w-24 text-right font-medium tabular-nums">
                  {taka(m.amountPaisa, locale)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
