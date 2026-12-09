import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { dateTime } from "@/components/cashbox/format";
import { PnlTable } from "@/components/finance/pnl-table";
import { PrintButton } from "@/components/front-desk/print-button";
import type { ProfitAndLoss } from "@/components/ops/types";
import { moduleContext } from "@/components/rooms-rates/module-frame";
import { getT } from "@/i18n/server";
import { getMe } from "@/lib/session";

export const metadata: Metadata = { title: "Profit & loss" };

type Props = { searchParams: Promise<{ year?: string }> };

/** A4 landscape-friendly profit and loss for printing or "Save as PDF". */
export default async function PrintPnlPage({ searchParams }: Props) {
  const frame = await moduleContext("finance", "pnl", "finance:read");
  if (frame.kind === "blocked") notFound();
  const { ctx } = frame;
  const { t } = await getT();
  const me = await getMe();
  const { year } = await searchParams;
  const y = Number(year);
  const pnl = await ctx.load<ProfitAndLoss>(
    `/finance/pnl${Number.isInteger(y) && y > 2000 && y < 2200 ? `?year=${y}` : ""}`,
  );
  return (
    <article className="space-y-6 text-sm" data-testid="pnl-print">
      <header className="flex items-start justify-between gap-6">
        <div>
          <div className="text-xl font-semibold">{pnl.propertyName}</div>
          <div className="text-lg">{t("finance.title", { year: pnl.year })}</div>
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
      <PnlTable pnl={pnl} compact />
      <footer className="border-t pt-3 text-xs text-muted-foreground">{t("finance.basis")}</footer>
    </article>
  );
}
