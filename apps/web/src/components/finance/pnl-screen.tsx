"use client";
import { Banner, Button, Card, NativeSelect, StatStrip } from "@resovia/ui";
import {
  DownloadIcon,
  PrinterIcon,
  TrendingDownIcon,
  TrendingUpIcon,
  WalletIcon,
} from "lucide-react";
import Link from "next/link";
import { useLocale, useT } from "@/i18n/client";
import { useFilters, useTaka } from "../ops/kit";
import type { ProfitAndLoss } from "../ops/types";
import { PnlTable } from "./pnl-table";

export function PnlScreen({
  propertyId,
  pnl,
  years,
}: {
  propertyId: string;
  pnl: ProfitAndLoss;
  years: number[];
}) {
  const t = useT();
  const locale = useLocale();
  const formatTaka = useTaka();
  const setFilter = useFilters();
  const thisYear = Number(pnl.today.slice(0, 4));
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <NativeSelect
          aria-label={t("finance.year")}
          className="w-32"
          value={String(pnl.year)}
          onChange={(e) =>
            setFilter({ year: Number(e.target.value) === thisYear ? null : e.target.value })
          }
        >
          {years.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </NativeSelect>
        <div className="flex gap-2">
          <Button asChild variant="outline">
            <a
              href={`/api/v1/properties/${propertyId}/finance/pnl/csv?year=${pnl.year}&lang=${locale}`}
            >
              <DownloadIcon /> {t("finance.csv")}
            </a>
          </Button>
          <Button asChild variant="outline">
            <Link href={`/print/finance/pnl?year=${pnl.year}`} target="_blank">
              <PrinterIcon /> {t("finance.print")}
            </Link>
          </Button>
        </div>
      </div>
      <StatStrip
        items={[
          {
            label: t("finance.totalIncome"),
            value: formatTaka(pnl.incomeTotal.total),
            icon: <TrendingUpIcon />,
          },
          {
            label: t("finance.totalExpenses"),
            value: formatTaka(pnl.expenseTotal.total),
            icon: <TrendingDownIcon />,
          },
          { label: t("finance.netProfit"), value: formatTaka(pnl.net.total), icon: <WalletIcon /> },
        ]}
      />
      {pnl.future && <Banner tone="info">{t("finance.futureYear")}</Banner>}
      <Card className="p-4">
        <PnlTable pnl={pnl} />
      </Card>
      <p className="text-xs text-muted-foreground">{t("finance.basis")}</p>
    </div>
  );
}
