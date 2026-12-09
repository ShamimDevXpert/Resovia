"use client";
import {
  ADJUST_REASON_LABELS,
  DEPARTMENT_LABELS,
  DEPARTMENTS,
  formatQty,
  MOVE_KIND_LABELS,
  MOVE_KINDS,
  UNIT_LABELS,
  type AdjustReason,
  type Department,
  type MoveKind,
  type StockUnit,
} from "@resovia/core/inventory";
import {
  Button,
  Card,
  DataTable,
  EmptyState,
  Input,
  NativeSelect,
  StatusChip,
  type ColumnDef,
  type StatusTone,
} from "@resovia/ui";
import { ArrowLeftRightIcon, Undo2Icon } from "lucide-react";
import * as React from "react";
import { dateTime } from "@/components/cashbox/format";
import { useLocale, useT } from "@/i18n/client";
import { lbl, Money, named, Pager, ReasonDialog, useFilters, useWrite } from "../ops/kit";
import type { StockMove, StockMoves } from "../ops/types";

export type MoveQuery = {
  kind?: string;
  department?: string;
  from?: string;
  to?: string;
  itemId?: string;
};

const KIND_TONE: Record<MoveKind, StatusTone> = {
  opening: "neutral",
  purchase: "success",
  issue: "info",
  adjustment: "warning",
};

export function MovementsScreen({
  propertyId,
  timeZone,
  data,
  query,
  canWrite,
}: {
  propertyId: string;
  timeZone: string;
  data: StockMoves;
  query: MoveQuery;
  canWrite: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const setFilter = useFilters();
  const write = useWrite();
  const [reversing, setReversing] = React.useState<StockMove | null>(null);

  const columns = React.useMemo<ColumnDef<StockMove, unknown>[]>(
    () => [
      {
        id: "when",
        header: t("ops.when"),
        cell: ({ row }) => (
          <span className="whitespace-nowrap text-sm">
            {dateTime(row.original.createdAt, timeZone, locale)}
          </span>
        ),
      },
      {
        id: "item",
        header: t("inventory.item"),
        cell: ({ row }) => <span className="font-medium">{named(row.original.item, locale)}</span>,
      },
      {
        id: "kind",
        header: t("inventory.moveKind"),
        cell: ({ row }) => {
          const m = row.original;
          return (
            <div className="flex flex-wrap items-center gap-1">
              <StatusChip tone={m.reversesId ? "neutral" : KIND_TONE[m.kind]}>
                {m.reversesId ? t("inventory.reversal") : lbl(MOVE_KIND_LABELS[m.kind], locale)}
              </StatusChip>
              {m.reversed && <StatusChip tone="neutral">{t("inventory.reversed")}</StatusChip>}
            </div>
          );
        },
      },
      {
        id: "qty",
        header: t("inventory.qty"),
        cell: ({ row }) => {
          const m = row.original;
          const u = lbl(
            UNIT_LABELS[m.item.unit as StockUnit] ?? { en: m.item.unit, bn: m.item.unit },
            locale,
          );
          return (
            <span
              className={`tabular font-medium ${m.quantityMilli < 0 ? "text-danger" : "text-success"}`}
            >
              {m.quantityMilli > 0 ? "+" : ""}
              {formatQty(m.quantityMilli)} {u}
            </span>
          );
        },
      },
      {
        id: "value",
        header: t("inventory.value"),
        cell: ({ row }) => <Money paisa={Math.abs(row.original.valuePaisa)} />,
      },
      {
        id: "balance",
        header: t("inventory.balance"),
        cell: ({ row }) => (
          <span className="tabular text-muted-foreground">
            {formatQty(row.original.balanceAfterMilli)}
          </span>
        ),
      },
      {
        id: "detail",
        header: t("inventory.detail"),
        cell: ({ row }) => {
          const m = row.original;
          const parts = [
            m.department && lbl(DEPARTMENT_LABELS[m.department as Department], locale),
            m.reason && lbl(ADJUST_REASON_LABELS[m.reason as AdjustReason], locale),
            m.purchaseOrder?.code,
            m.note,
          ].filter(Boolean);
          return <span className="text-sm text-muted-foreground">{parts.join(" · ") || "—"}</span>;
        },
      },
      {
        id: "by",
        header: t("ops.by"),
        cell: ({ row }) => <span className="text-sm">{row.original.by ?? "—"}</span>,
      },
      ...(canWrite
        ? [
            {
              id: "actions",
              header: "",
              enableSorting: false,
              cell: ({ row }) =>
                !row.original.reversesId && !row.original.reversed ? (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("inventory.reverse")}
                    title={t("inventory.reverse")}
                    onClick={() => setReversing(row.original)}
                  >
                    <Undo2Icon />
                  </Button>
                ) : null,
            } satisfies ColumnDef<StockMove, unknown>,
          ]
        : []),
    ],
    [t, locale, timeZone, canWrite],
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <NativeSelect
          aria-label={t("inventory.moveKind")}
          className="w-40"
          value={query.kind ?? ""}
          onChange={(e) => setFilter({ kind: e.target.value })}
        >
          <option value="">{t("inventory.allKinds")}</option>
          {MOVE_KINDS.map((k) => (
            <option key={k} value={k}>
              {lbl(MOVE_KIND_LABELS[k], locale)}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect
          aria-label={t("inventory.department")}
          className="w-44"
          value={query.department ?? ""}
          onChange={(e) => setFilter({ department: e.target.value })}
        >
          <option value="">{t("inventory.allDepartments")}</option>
          {DEPARTMENTS.map((d) => (
            <option key={d} value={d}>
              {lbl(DEPARTMENT_LABELS[d], locale)}
            </option>
          ))}
        </NativeSelect>
        <Input
          type="date"
          aria-label={t("forms.from")}
          className="w-40"
          defaultValue={query.from}
          onChange={(e) => setFilter({ from: e.target.value })}
        />
        <Input
          type="date"
          aria-label={t("forms.to")}
          className="w-40"
          defaultValue={query.to}
          onChange={(e) => setFilter({ to: e.target.value })}
        />
      </div>
      <Card className="p-4">
        <DataTable
          columns={columns}
          data={data.items}
          getRowId={(m) => m.id}
          empty={<EmptyState icon={<ArrowLeftRightIcon />} title={t("inventory.noMoves")} />}
        />
      </Card>
      <Pager page={data.page} pageSize={data.pageSize} total={data.total} />
      <ReasonDialog
        open={reversing !== null}
        onOpenChange={(o) => !o && setReversing(null)}
        title={t("inventory.reverseTitle")}
        description={t("inventory.reverseHint")}
        submitLabel={t("inventory.reverse")}
        onSubmit={async (note) => {
          if (!reversing) return null;
          const res = await write(
            "POST",
            `/properties/${propertyId}/inventory/moves/${reversing.id}/reverse`,
            { note },
            t("inventory.reversedToast"),
          );
          return res.error;
        }}
      />
    </div>
  );
}
