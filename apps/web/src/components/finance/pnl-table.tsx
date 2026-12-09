"use client";
import { MONTH_LABELS, type PnlLine } from "@resovia/core/finance";
import { cn } from "@resovia/ui";
import { useLocale, useT } from "@/i18n/client";
import { lbl, useTaka } from "../ops/kit";
import type { ProfitAndLoss } from "../ops/types";

/** Months across, income then expenses then net profit. Shared by the screen and the A4 print. */
export function PnlTable({ pnl, compact }: { pnl: ProfitAndLoss; compact?: boolean }) {
  const t = useT();
  const locale = useLocale();
  const formatTaka = useTaka();
  const months = pnl.months;
  const cell = (v: number) => (v === 0 ? "—" : formatTaka(v));
  const row = (
    line: PnlLine,
    opts: { strong?: boolean; tone?: "danger" | "success"; label?: string } = {},
  ) => (
    <tr key={line.key} className={cn("border-b", opts.strong && "font-semibold")}>
      <th
        scope="row"
        className="sticky left-0 bg-card py-1.5 pr-4 text-left font-normal whitespace-nowrap"
      >
        <span className={cn(opts.strong && "font-semibold")}>
          {opts.label ?? lbl(line.label, locale)}
        </span>
      </th>
      {months.map((m) => {
        const v = line.months[m - 1] ?? 0;
        return (
          <td
            key={m}
            className={cn(
              "tabular px-2 py-1.5 text-right whitespace-nowrap",
              opts.tone === "danger" && v < 0 && "text-danger",
            )}
          >
            {cell(v)}
          </td>
        );
      })}
      <td
        className={cn(
          "tabular bg-muted/40 px-2 py-1.5 text-right font-medium whitespace-nowrap",
          opts.tone === "danger" && line.total < 0 && "text-danger",
        )}
      >
        {cell(line.total)}
      </td>
    </tr>
  );
  const heading = (label: string) => (
    <tr>
      <th
        colSpan={months.length + 2}
        className="pt-4 pb-1 text-left text-xs font-semibold tracking-wide text-muted-foreground uppercase"
      >
        {label}
      </th>
    </tr>
  );
  return (
    <div className="overflow-x-auto">
      <table
        className={cn("w-full border-collapse", compact ? "text-xs" : "text-sm")}
        data-testid="pnl-table"
      >
        <thead>
          <tr className="border-b text-muted-foreground">
            <th className="sticky left-0 bg-card py-2 pr-4 text-left font-medium" />
            {months.map((m) => (
              <th key={m} className="px-2 py-2 text-right font-medium">
                {lbl(MONTH_LABELS[m - 1]!, locale)}
              </th>
            ))}
            <th className="bg-muted/40 px-2 py-2 text-right font-medium">{t("finance.year")}</th>
          </tr>
        </thead>
        <tbody>
          {heading(t("finance.income"))}
          {pnl.income.map((l) => row(l))}
          {row(pnl.incomeTotal, { strong: true, label: t("finance.totalIncome") })}
          {heading(t("finance.expenses"))}
          {pnl.expenses.length === 0 && (
            <tr className="border-b">
              <td colSpan={months.length + 2} className="py-1.5 text-muted-foreground">
                {t("finance.noExpenses")}
              </td>
            </tr>
          )}
          {pnl.expenses.map((l) => row(l))}
          {row(pnl.expenseTotal, { strong: true, label: t("finance.totalExpenses") })}
          {heading(t("finance.result"))}
          {row(pnl.net, { strong: true, tone: "danger", label: t("finance.netProfit") })}
          <tr className="border-b text-muted-foreground">
            <th scope="row" className="sticky left-0 bg-card py-1.5 pr-4 text-left font-normal">
              {t("finance.margin")}
            </th>
            {months.map((m) => {
              const bps = pnl.marginBps[m - 1];
              return (
                <td key={m} className="tabular px-2 py-1.5 text-right">
                  {bps == null ? "—" : `${(bps / 100).toFixed(1)}%`}
                </td>
              );
            })}
            <td className="tabular bg-muted/40 px-2 py-1.5 text-right">
              {pnl.marginTotalBps == null ? "—" : `${(pnl.marginTotalBps / 100).toFixed(1)}%`}
            </td>
          </tr>
          {heading(t("finance.memo"))}
          {row(pnl.serviceCharge, { label: t("finance.serviceCharge") })}
          {row(pnl.vat, { label: t("finance.vat") })}
        </tbody>
      </table>
    </div>
  );
}
