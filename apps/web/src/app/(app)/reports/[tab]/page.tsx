import { notFound } from "next/navigation";
import { renderReport } from "@/components/reports/load";
import { isReportTab, parseRange, REPORT_TABS } from "@/components/reports/range";
import { ReportToolbar } from "@/components/reports/toolbar";
import { moduleContext } from "@/components/rooms-rates/module-frame";
import { getT } from "@/i18n/server";
import { getMe } from "@/lib/session";

type Props = {
  params: Promise<{ tab: string }>;
  searchParams: Promise<{ from?: string; to?: string; outlet?: string }>;
};
const UUID = /^[0-9a-f-]{36}$/i;

export default async function ReportPage({ params, searchParams }: Props) {
  const { tab } = await params;
  if (!isReportTab(tab)) notFound();
  const sp = await searchParams;
  const frame = await moduleContext("reports", tab, "reports:read");
  if (frame.kind === "blocked") return frame.page;
  const { ctx, header } = frame;
  const { t } = await getT();
  const me = await getMe();
  const features = me?.current?.features ?? [];
  const range = parseRange(sp, ctx.property.timezone);
  const outletId = tab === "restaurant" && sp.outlet && UUID.test(sp.outlet) ? sp.outlet : null;
  const q = `from=${range.from}&to=${range.to}${outletId ? `&outletId=${outletId}` : ""}`;
  return (
    <div className="flex flex-col gap-6">
      {header}
      <ReportToolbar
        t={t}
        tab={tab}
        range={range}
        timeZone={ctx.property.timezone}
        csvHref={`/api/v1/properties/${ctx.property.id}/reports/${REPORT_TABS[tab]}/csv?${q}&lang=${ctx.locale}`}
        printHref={`/print/reports/${tab}?${q.replace("outletId", "outlet")}`}
      />
      <p className="text-xs text-muted-foreground print:hidden">
        {t("reports.note", { tz: ctx.property.timezone })}
      </p>
      {await renderReport(tab, ctx, range, features, t, outletId)}
    </div>
  );
}
