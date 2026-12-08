"use client";
import { DENOMINATIONS } from "@resovia/core/cashbox";
import { Button, Card, DataTable, StatusChip, cn, type ColumnDef } from "@resovia/ui";
import { KeyRoundIcon } from "lucide-react";
import * as React from "react";
import { useLocale, useT } from "@/i18n/client";
import { useToast } from "../bookings/toast";
import { PinDialog } from "./dialogs";
import { businessDay, clock, drawerName, signedTaka, taka } from "./format";
import type { ClosedDay, ClosedDays } from "./types";

export function ClosedScreen({
  propertyId,
  timeZone,
  data,
  canApprove,
}: {
  propertyId: string;
  timeZone: string;
  data: ClosedDays;
  canApprove: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const toast = useToast();
  const [pinOpen, setPinOpen] = React.useState(false);

  const columns = React.useMemo<ColumnDef<ClosedDay, unknown>[]>(
    () => [
      {
        accessorKey: "businessDate",
        header: t("cashbox.closedDays"),
        cell: ({ row }) => {
          const d = row.original;
          return (
            <div className="flex flex-col">
              <span className="font-medium">{businessDay(d.businessDate, locale)}</span>
              <span className="text-xs text-muted-foreground">
                {t("cashbox.openedClosed", {
                  opened: `${clock(d.openedAt, timeZone, locale)} ${d.openedBy}`,
                  closed: `${clock(d.closedAt, timeZone, locale)} ${d.closedBy}`,
                })}
              </span>
            </div>
          );
        },
      },
      {
        id: "drawer",
        header: t("cashbox.drawer"),
        accessorFn: (d) =>
          drawerName({ kind: d.cashboxKind, name: d.cashboxName }, t("cashbox.frontDesk")),
      },
      {
        accessorKey: "expectedPaisa",
        header: () => <div className="text-right">{t("cashbox.expectedShort")}</div>,
        cell: ({ row }) => (
          <div className="tabular text-right">{taka(row.original.expectedPaisa, locale)}</div>
        ),
      },
      {
        accessorKey: "countedPaisa",
        header: () => <div className="text-right">{t("cashbox.counted")}</div>,
        cell: ({ row }) => (
          <div className="tabular text-right font-medium">
            {taka(row.original.countedPaisa, locale)}
          </div>
        ),
      },
      {
        accessorKey: "variancePaisa",
        header: () => <div className="text-right">{t("cashbox.variance")}</div>,
        cell: ({ row }) => {
          const v = row.original.variancePaisa;
          return (
            <div className="flex justify-end">
              <StatusChip tone={v === 0 ? "success" : v > 0 ? "info" : "danger"}>
                {v === 0 ? t("cashbox.balanced") : signedTaka(v, locale)}
              </StatusChip>
            </div>
          );
        },
      },
      {
        id: "count",
        header: t("cashbox.denominations"),
        enableSorting: false,
        cell: ({ row }) => (
          <span className="text-xs text-muted-foreground">
            {DENOMINATIONS.filter((d) => row.original.denominations[`${d}`])
              .map((d) => `৳${d}×${row.original.denominations[`${d}`]}`)
              .join(" · ")}
          </span>
        ),
      },
      {
        accessorKey: "note",
        header: t("cashbox.note"),
        enableSorting: false,
        cell: ({ row }) => (
          <div className="flex flex-col text-sm">
            {row.original.note && <span>{row.original.note}</span>}
            {row.original.approvedBy && (
              <span className="text-xs text-muted-foreground">
                {t("cashbox.approvedBy", { name: row.original.approvedBy })}
              </span>
            )}
          </div>
        ),
      },
    ],
    [t, locale, timeZone],
  );

  return (
    <Card className="flex flex-col gap-3 p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {t("cashbox.closedHint", {
            n: data.total,
            amount: signedTaka(data.totalVariancePaisa, locale),
          })}
        </p>
        {canApprove && (
          <Button variant="outline" size="sm" onClick={() => setPinOpen(true)}>
            <KeyRoundIcon /> {t("cashbox.setPin")}
          </Button>
        )}
      </div>
      <DataTable
        columns={columns}
        data={data.items}
        getRowId={(d) => d.id}
        empty={t("cashbox.noClosedDays")}
        className={cn(data.items.length === 0 && "min-h-24")}
      />
      <PinDialog
        base={`/properties/${propertyId}`}
        open={pinOpen}
        onOpenChange={setPinOpen}
        onDone={() => toast({ tone: "success", text: t("cashbox.pinSaved") })}
      />
    </Card>
  );
}
