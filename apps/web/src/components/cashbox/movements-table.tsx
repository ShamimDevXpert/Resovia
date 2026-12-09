"use client";
import { Button, DataTable, StatusChip, cn, type ColumnDef } from "@resovia/ui";
import { ArrowDownLeftIcon, ArrowUpRightIcon, Undo2Icon } from "lucide-react";
import * as React from "react";
import { useLocale, useT } from "@/i18n/client";
import { categoryLabel, dateTime, drawerName, signedTaka } from "./format";
import type { CashEntry } from "./types";

/**
 * Cash movements, newest first. Entries are never edited: an entry whose day is
 * still open can be reversed, except cash that came from a payment.
 */
export function MovementsTable({
  entries,
  timeZone,
  openSessionIds,
  canWrite,
  showDrawer,
  onReverse,
  empty,
}: {
  entries: CashEntry[];
  timeZone: string;
  openSessionIds: ReadonlySet<string>;
  canWrite: boolean;
  showDrawer?: boolean;
  onReverse: (entry: CashEntry) => void;
  empty?: React.ReactNode;
}) {
  const t = useT();
  const locale = useLocale();
  const columns = React.useMemo<ColumnDef<CashEntry, unknown>[]>(
    () => [
      {
        accessorKey: "createdAt",
        header: t("cashbox.time"),
        cell: ({ row }) => (
          <span className="tabular whitespace-nowrap text-muted-foreground">
            {dateTime(row.original.createdAt, timeZone, locale)}
          </span>
        ),
      },
      ...(showDrawer
        ? [
            {
              id: "drawer",
              header: t("cashbox.drawer"),
              accessorFn: (e) =>
                drawerName({ kind: e.cashboxKind, name: e.cashboxName }, t("cashbox.frontDesk")),
            } satisfies ColumnDef<CashEntry, unknown>,
          ]
        : []),
      {
        accessorKey: "category",
        header: t("cashbox.category"),
        cell: ({ row }) => {
          const e = row.original;
          return (
            <div className="flex flex-wrap items-center gap-2">
              <span className="flex items-center gap-1.5 font-medium [&_svg]:size-3.5">
                {e.direction === "in" ? (
                  <ArrowDownLeftIcon className="text-success" />
                ) : (
                  <ArrowUpRightIcon className="text-danger" />
                )}
                {categoryLabel(e.category, locale)}
              </span>
              {e.reversesId && <StatusChip tone="neutral">{t("cashbox.reversal")}</StatusChip>}
              {e.reversedBy && <StatusChip tone="warning">{t("cashbox.reversed")}</StatusChip>}
              {e.sourceType === "payment" && (
                <StatusChip tone="info">{t("cashbox.fromPayment")}</StatusChip>
              )}
              {e.handoverId && !e.reversesId && (
                <StatusChip tone="accent">{t("cashbox.handoverChip")}</StatusChip>
              )}
            </div>
          );
        },
      },
      {
        accessorKey: "note",
        header: t("cashbox.note"),
        enableSorting: false,
        cell: ({ row }) => (
          <span className="line-clamp-2 text-muted-foreground">{row.original.note}</span>
        ),
      },
      {
        id: "by",
        header: t("cashbox.by"),
        accessorFn: (e) => e.createdBy.name,
      },
      {
        accessorKey: "amountPaisa",
        header: () => <div className="text-right">{t("cashbox.amount")}</div>,
        cell: ({ row }) => {
          const e = row.original;
          const v = e.direction === "in" ? e.amountPaisa : -e.amountPaisa;
          return (
            <div
              className={cn(
                "tabular text-right font-semibold whitespace-nowrap",
                v > 0 ? "text-success" : "text-danger",
                (e.reversedBy || e.reversesId) && "opacity-60",
              )}
            >
              {signedTaka(v, locale)}
            </div>
          );
        },
      },
      ...(canWrite
        ? [
            {
              id: "actions",
              header: "",
              enableSorting: false,
              cell: ({ row }) => {
                const e = row.original;
                if (e.reversesId || e.reversedBy || !openSessionIds.has(e.sessionId)) return null;
                if (e.sourceType === "payment")
                  return (
                    <span className="text-xs whitespace-nowrap text-muted-foreground">
                      {t("cashbox.fromPaymentHint")}
                    </span>
                  );
                return (
                  <div className="flex justify-end">
                    <Button size="sm" variant="ghost" onClick={() => onReverse(e)}>
                      <Undo2Icon /> {t("cashbox.reverse")}
                    </Button>
                  </div>
                );
              },
            } satisfies ColumnDef<CashEntry, unknown>,
          ]
        : []),
    ],
    [t, locale, timeZone, showDrawer, canWrite, openSessionIds, onReverse],
  );
  return <DataTable columns={columns} data={entries} empty={empty} getRowId={(e) => e.id} />;
}
