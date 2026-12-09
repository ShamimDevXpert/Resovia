"use client";
import { PLAN_LABELS } from "@resovia/core";
import { Button, Card, DataTable, StatusChip, type ColumnDef } from "@resovia/ui";
import * as React from "react";
import { useLocale, useT } from "@/i18n/client";
import { day, taka } from "./format";
import { INVOICE_TONE, InvoiceDialog } from "./invoice-dialog";
import type { BillingOverview, InvoiceJson } from "./types";

export function InvoicesScreen({ data, canManage }: { data: BillingOverview; canManage: boolean }) {
  const t = useT();
  const locale = useLocale();
  const [open, setOpen] = React.useState<InvoiceJson | null>(null);
  const columns = React.useMemo<ColumnDef<InvoiceJson, unknown>[]>(
    () => [
      {
        accessorKey: "number",
        header: t("billing.invoices.number"),
        cell: ({ row }) => (
          <div className="flex flex-col">
            <span className="font-medium">{row.original.number}</span>
            <span className="text-xs text-muted-foreground">
              {day(row.original.issuedAt, locale)}
            </span>
          </div>
        ),
      },
      {
        id: "kind",
        header: t("billing.invoices.kind"),
        accessorFn: (i) =>
          `${t(`billing.invoices.kinds.${i.kind}`)} · ${PLAN_LABELS[i.planCode][locale]}`,
      },
      {
        id: "period",
        header: t("billing.invoices.period"),
        enableSorting: false,
        cell: ({ row }) =>
          row.original.periodStart && row.original.periodEnd ? (
            <span className="text-sm">
              {day(row.original.periodStart, locale)} – {day(row.original.periodEnd, locale)}
            </span>
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
      },
      {
        accessorKey: "totalPaisa",
        header: () => <div className="text-right">{t("billing.invoices.total")}</div>,
        cell: ({ row }) => (
          <div className="tabular text-right font-medium">
            {taka(row.original.totalPaisa, locale)}
          </div>
        ),
      },
      {
        accessorKey: "status",
        header: t("billing.invoices.status"),
        cell: ({ row }) => {
          const i = row.original;
          return (
            <div className="flex flex-col items-start gap-0.5">
              <StatusChip tone={INVOICE_TONE[i.status]}>
                {t(`billing.invoices.statuses.${i.status}`)}
              </StatusChip>
              <span className="text-xs text-muted-foreground">
                {i.status === "paid" && i.paidAt
                  ? t("billing.invoices.paidOn", { date: day(i.paidAt, locale) })
                  : i.status === "open"
                    ? t("billing.due", { date: day(i.dueAt, locale) })
                    : ""}
              </span>
            </div>
          );
        },
      },
      {
        id: "view",
        header: "",
        enableSorting: false,
        cell: ({ row }) => (
          <Button variant="outline" size="sm" onClick={() => setOpen(row.original)}>
            {t("billing.invoices.view")}
          </Button>
        ),
      },
    ],
    [t, locale],
  );
  return (
    <Card className="p-5">
      <DataTable
        columns={columns}
        data={data.invoices}
        getRowId={(i) => i.id}
        empty={t("billing.invoices.empty")}
      />
      <InvoiceDialog invoice={open} onOpenChange={(o) => !o && setOpen(null)} canPay={canManage} />
    </Card>
  );
}
