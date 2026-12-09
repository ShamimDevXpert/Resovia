"use client";
import { formatTaka } from "@resovia/core/money";
import { Banner, Button, Card, EmptyState, StatCard } from "@resovia/ui";
import { ChevronLeftIcon, ChevronRightIcon, DownloadIcon, WalletIcon } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useLocale, useT } from "@/i18n/client";
import { businessDay } from "../cashbox/format";
import { monthLabel, PersonCell, shiftMonth } from "./shared";
import type { PayrollPreview } from "./types";

export function PayrollScreen({
  propertyId,
  data,
  today,
}: {
  propertyId: string;
  data: PayrollPreview;
  today: string;
}) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const tk = (p: number) => formatTaka(p, { bangla: locale === "bn" });
  const csv = (lang: "en" | "bn") =>
    `/api/v1/properties/${propertyId}/staff/payroll/csv?month=${data.month}&lang=${lang}`;
  const noSalary = data.rows.length > 0 && data.rows.every((r) => r.basePaisa === 0);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          size="icon"
          aria-label={t("staff.hist.prev")}
          onClick={() => router.replace(`${pathname}?month=${shiftMonth(data.month, -1)}`)}
        >
          <ChevronLeftIcon />
        </Button>
        <span className="min-w-40 text-center font-medium">{monthLabel(data.month, locale)}</span>
        <Button
          variant="outline"
          size="icon"
          aria-label={t("staff.hist.next")}
          disabled={data.month >= today.slice(0, 7)}
          onClick={() => router.replace(`${pathname}?month=${shiftMonth(data.month, 1)}`)}
        >
          <ChevronRightIcon />
        </Button>
        <div className="ms-auto flex gap-2">
          <Button asChild variant="outline">
            <a href={csv("bn")} download>
              {t("staff.pay.downloadBn")}
            </a>
          </Button>
          <Button asChild>
            <a href={csv("en")} download data-testid="payroll-csv">
              <DownloadIcon /> {t("staff.pay.download")}
            </a>
          </Button>
        </div>
      </div>
      {!data.complete && (
        <Banner tone="info">
          {t("staff.pay.incomplete", { date: businessDay(today, locale) })}
        </Banner>
      )}
      {noSalary && <Banner>{t("staff.pay.noSalary")}</Banner>}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          icon={<WalletIcon />}
          label={t("staff.pay.total")}
          value={tk(data.totalPaisa)}
          size="lg"
        />
        <StatCard label={t("staff.pay.people")} value={data.rows.length} size="lg" />
      </div>
      {data.rows.length === 0 ? (
        <EmptyState icon={<WalletIcon />} title={t("staff.pay.empty")} />
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-sm" data-testid="payroll-table">
            <thead className="border-b bg-muted/50 text-xs text-muted-foreground">
              <tr className="text-right">
                <th className="px-4 py-2.5 text-left font-medium">{t("staff.att.employee")}</th>
                <th className="px-2 py-2.5 font-medium">{t("staff.pay.col.present")}</th>
                <th className="px-2 py-2.5 font-medium">{t("staff.pay.col.half")}</th>
                <th className="px-2 py-2.5 font-medium">{t("staff.pay.col.absent")}</th>
                <th className="px-2 py-2.5 font-medium">{t("staff.pay.col.paidLeave")}</th>
                <th className="px-2 py-2.5 font-medium">{t("staff.pay.col.unpaid")}</th>
                <th className="px-2 py-2.5 font-medium">{t("staff.pay.col.off")}</th>
                <th className="px-2 py-2.5 font-medium">{t("staff.pay.col.notMarked")}</th>
                <th className="px-2 py-2.5 font-medium">{t("staff.pay.col.late")}</th>
                <th className="px-2 py-2.5 font-medium">{t("staff.pay.col.payable")}</th>
                <th className="px-2 py-2.5 font-medium">{t("staff.pay.col.base")}</th>
                <th className="px-4 py-2.5 font-medium">{t("staff.pay.col.gross")}</th>
              </tr>
            </thead>
            <tbody className="tabular divide-y text-right">
              {data.rows.map((r) => (
                <tr key={r.staffId}>
                  <td className="px-4 py-2 text-left">
                    <PersonCell name={r.name} code={r.employeeCode} sub={r.department} />
                  </td>
                  <td className="px-2 py-2">{r.present}</td>
                  <td className="px-2 py-2">{r.halfDays}</td>
                  <td className="px-2 py-2">{r.absent}</td>
                  <td className="px-2 py-2">{r.paidLeave}</td>
                  <td className="px-2 py-2">{r.unpaidLeave}</td>
                  <td className="px-2 py-2">{r.off}</td>
                  <td className="px-2 py-2">{r.notMarked}</td>
                  <td className="px-2 py-2">{r.lateDays}</td>
                  <td className="px-2 py-2 font-medium">{(r.payableHalfDays / 2).toFixed(1)}</td>
                  <td className="px-2 py-2 whitespace-nowrap">
                    {tk(r.basePaisa)}
                    <div className="text-xs text-muted-foreground">
                      {t(`staff.basis.${r.basis}`)}
                    </div>
                  </td>
                  <td className="px-4 py-2 font-semibold whitespace-nowrap">{tk(r.grossPaisa)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      <p className="text-xs text-muted-foreground">{t("staff.pay.rules")}</p>
    </div>
  );
}
