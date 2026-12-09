import { findModule } from "@resovia/core";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { businessDay, dateTime } from "@/components/cashbox/format";
import { PrintButton } from "@/components/front-desk/print-button";
import { renderReport } from "@/components/reports/load";
import { isReportTab, parseRange } from "@/components/reports/range";
import { moduleContext } from "@/components/rooms-rates/module-frame";
import { getT } from "@/i18n/server";
import { getMe } from "@/lib/session";

export const metadata: Metadata = { title: "Report" };

type Props = {
  params: Promise<{ tab: string }>;
  searchParams: Promise<{ from?: string; to?: string; outlet?: string }>;
};
const UUID = /^[0-9a-f-]{36}$/i;

/** A4 report for printing or "Save as PDF" (same tables as the screen; Bangla renders as on screen). */
export default async function PrintReportPage({ params, searchParams }: Props) {
  const { tab } = await params;
  if (!isReportTab(tab)) notFound();
  const sp = await searchParams;
  const frame = await moduleContext("reports", tab, "reports:read");
  if (frame.kind === "blocked") notFound();
  const { ctx } = frame;
  const { t } = await getT();
  const me = await getMe();
  const range = parseRange(sp, ctx.property.timezone);
  const outletId = tab === "restaurant" && sp.outlet && UUID.test(sp.outlet) ? sp.outlet : null;
  const mod = findModule("reports")!;
  const label = mod.tabs.find((x) => x.slug === tab)?.label[ctx.locale] ?? tab;
  return (
    <article className="space-y-6 text-sm" data-testid="report-print">
      <header className="flex items-start justify-between gap-6">
        <div>
          <div className="text-xl font-semibold">{ctx.property.name}</div>
          <div className="text-lg">{label}</div>
          <div className="text-muted-foreground">
            {t("reports.range", {
              from: businessDay(range.from, ctx.locale),
              to: businessDay(range.to, ctx.locale),
            })}
          </div>
        </div>
        <div className="text-right text-xs text-muted-foreground">
          <div>
            {t("reports.printedAt", {
              date: dateTime(new Date().toISOString(), ctx.property.timezone, ctx.locale),
            })}
          </div>
          <div>{me?.user.name}</div>
          <div className="mt-2">
            <PrintButton label={t("reports.pdf")} />
          </div>
        </div>
      </header>
      {await renderReport(tab, ctx, range, me?.current?.features ?? [], t, outletId)}
      <footer className="border-t pt-3 text-xs text-muted-foreground">
        {t("reports.note", { tz: ctx.property.timezone })} · Resovia
      </footer>
    </article>
  );
}
