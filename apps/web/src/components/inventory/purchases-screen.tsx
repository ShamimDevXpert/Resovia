"use client";
import {
  formatQty,
  PO_STATUS_LABELS,
  PO_STATUSES,
  poLineTotal,
  UNIT_LABELS,
  type PoStatus,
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  type ColumnDef,
  type StatusTone,
} from "@resovia/ui";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@resovia/ui/primitives/dialog";
import { ClipboardListIcon, PlusIcon, Trash2Icon } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import { businessDay } from "@/components/cashbox/format";
import { apiGet } from "@/components/rooms-rates/client-api";
import { Field, FormDialog, takaInput, text } from "@/components/rooms-rates/form";
import { useLocale, useT } from "@/i18n/client";
import {
  lbl,
  Money,
  named,
  readQty,
  readTaka,
  ReasonDialog,
  useFilters,
  useTaka,
  useWrite,
} from "../ops/kit";
import type { PoSummary, PurchaseOrder, StockItem, Supplier } from "../ops/types";

const STATUS_TONE: Record<PoStatus, StatusTone> = {
  draft: "neutral",
  ordered: "info",
  partially_received: "warning",
  received: "success",
  cancelled: "neutral",
};

export function PurchasesScreen({
  propertyId,
  orders,
  suppliers,
  items,
  status,
  canWrite,
  canPay,
}: {
  propertyId: string;
  orders: PoSummary[];
  suppliers: Supplier[];
  items: StockItem[];
  status: string;
  canWrite: boolean;
  canPay: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const setFilter = useFilters();
  const [creating, setCreating] = React.useState(false);
  const [openId, setOpenId] = React.useState<string | null>(null);

  const columns = React.useMemo<ColumnDef<PoSummary, unknown>[]>(
    () => [
      {
        accessorKey: "code",
        header: t("inventory.po"),
        cell: ({ row }) => (
          <button
            type="button"
            className="font-medium text-primary hover:underline"
            onClick={() => setOpenId(row.original.id)}
          >
            {row.original.code}
          </button>
        ),
      },
      {
        id: "supplier",
        header: t("inventory.supplier"),
        cell: ({ row }) => row.original.supplier.name,
      },
      {
        id: "date",
        header: t("inventory.orderDate"),
        cell: ({ row }) => (
          <span className="whitespace-nowrap text-sm">
            {businessDay(row.original.orderDate, locale)}
          </span>
        ),
      },
      {
        id: "status",
        header: t("rooms.status"),
        cell: ({ row }) => (
          <StatusChip tone={STATUS_TONE[row.original.status]} dot>
            {lbl(PO_STATUS_LABELS[row.original.status], locale)}
          </StatusChip>
        ),
      },
      {
        id: "total",
        header: t("inventory.total"),
        cell: ({ row }) => <Money paisa={row.original.totalPaisa} className="font-medium" />,
      },
      {
        id: "received",
        header: t("inventory.receivedValue"),
        cell: ({ row }) => <Money paisa={row.original.receivedValuePaisa} />,
      },
      {
        id: "due",
        header: t("inventory.due"),
        cell: ({ row }) =>
          row.original.duePaisa > 0 ? (
            <Money paisa={row.original.duePaisa} className="font-medium text-warning" />
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
      },
    ],
    [t, locale],
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <NativeSelect
          aria-label={t("rooms.status")}
          className="w-48"
          value={status}
          onChange={(e) => setFilter({ status: e.target.value === "open" ? null : e.target.value })}
        >
          <option value="open">{t("inventory.openOrders")}</option>
          <option value="all">{t("forms.all")}</option>
          {PO_STATUSES.map((s) => (
            <option key={s} value={s}>
              {lbl(PO_STATUS_LABELS[s], locale)}
            </option>
          ))}
        </NativeSelect>
        {canWrite && (
          <Button onClick={() => setCreating(true)} disabled={!suppliers.length || !items.length}>
            <PlusIcon /> {t("inventory.newPo")}
          </Button>
        )}
      </div>
      {canWrite && (!suppliers.length || !items.length) && (
        <p className="text-sm text-muted-foreground">{t("inventory.poNeeds")}</p>
      )}
      <Card className="p-4">
        <DataTable
          columns={columns}
          data={orders}
          getRowId={(o) => o.id}
          empty={<EmptyState icon={<ClipboardListIcon />} title={t("inventory.noOrders")} />}
        />
      </Card>
      <NewPoDialog
        propertyId={propertyId}
        open={creating}
        onOpenChange={setCreating}
        suppliers={suppliers}
        items={items}
      />
      <PoDialog
        propertyId={propertyId}
        poId={openId}
        onClose={() => setOpenId(null)}
        canWrite={canWrite}
        canPay={canPay}
      />
    </div>
  );
}

type Line = { key: number; itemId: string; qty: string; cost: string };

function NewPoDialog({
  propertyId,
  open,
  onOpenChange,
  suppliers,
  items,
}: {
  propertyId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  suppliers: Supplier[];
  items: StockItem[];
}) {
  const t = useT();
  const locale = useLocale();
  const write = useWrite();
  const formatTaka = useTaka();
  const [lines, setLines] = React.useState<Line[]>([]);
  const [place, setPlace] = React.useState(true);
  const nextKey = React.useRef(1);
  React.useEffect(() => {
    if (open) setLines([{ key: 0, itemId: "", qty: "", cost: "" }]);
  }, [open]);
  const byId = new Map(items.map((i) => [i.id, i]));
  const update = (key: number, patch: Partial<Line>) =>
    setLines((all) => all.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const total = lines.reduce((sum, l) => {
    const q = readQty(l.qty);
    const c = readTaka(l.cost || "0");
    return Number.isNaN(q) || Number.isNaN(c)
      ? sum
      : sum + poLineTotal({ quantityMilli: q, unitCostPaisa: c });
  }, 0);

  const save = async (form: FormData) => {
    const picked = lines.filter((l) => l.itemId);
    if (!picked.length) return t("inventory.pickItems");
    const body = [];
    for (const l of picked) {
      const q = readQty(l.qty);
      const c = readTaka(l.cost || "0");
      if (Number.isNaN(q) || q <= 0) return t("inventory.badQty");
      if (Number.isNaN(c) || c < 0) return t("inventory.badCost");
      body.push({ itemId: l.itemId, quantityMilli: q, unitCostPaisa: c });
    }
    const res = await write(
      "POST",
      `/properties/${propertyId}/inventory/purchase-orders`,
      {
        supplierId: text(form, "supplierId"),
        expectedDate: text(form, "expectedDate"),
        note: text(form, "note"),
        lines: body,
        place,
      },
      place ? t("inventory.poPlaced") : t("inventory.poSaved"),
    );
    return res.error;
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("inventory.newPo")}
      onSubmit={save}
      submitLabel={place ? t("inventory.placeOrder") : t("inventory.saveDraft")}
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label={t("inventory.supplier")}>
          <NativeSelect name="supplierId" required defaultValue="">
            <option value="" disabled>
              —
            </option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label={t("inventory.expectedDate")}>
          <Input name="expectedDate" type="date" />
        </Field>
      </div>
      <div className="flex flex-col gap-2">
        {lines.map((l) => {
          const item = byId.get(l.itemId);
          const u = item ? lbl(UNIT_LABELS[item.unit as StockUnit], locale) : t("inventory.qty");
          return (
            <div key={l.key} className="flex items-end gap-2">
              <Field label={t("inventory.item")} className="flex-1">
                <NativeSelect
                  value={l.itemId}
                  onChange={(e) => {
                    const it = byId.get(e.target.value);
                    update(l.key, {
                      itemId: e.target.value,
                      cost: l.cost || (it?.avgCostPaisa ? takaInput(it.avgCostPaisa) : ""),
                      qty:
                        l.qty || (it?.suggestedOrderMilli ? formatQty(it.suggestedOrderMilli) : ""),
                    });
                  }}
                >
                  <option value="">—</option>
                  {items.map((i) => (
                    <option key={i.id} value={i.id}>
                      {named(i, locale)}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <Field label={u} className="w-24">
                <Input
                  inputMode="decimal"
                  value={l.qty}
                  onChange={(e) => update(l.key, { qty: e.target.value })}
                />
              </Field>
              <Field label={t("inventory.unitCost")} className="w-28">
                <Input
                  inputMode="decimal"
                  value={l.cost}
                  onChange={(e) => update(l.key, { cost: e.target.value })}
                />
              </Field>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={t("forms.delete")}
                disabled={lines.length === 1}
                onClick={() => setLines((all) => all.filter((x) => x.key !== l.key))}
              >
                <Trash2Icon />
              </Button>
            </div>
          );
        })}
        <div className="flex items-center justify-between">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              setLines((all) => [...all, { key: nextKey.current++, itemId: "", qty: "", cost: "" }])
            }
          >
            <PlusIcon /> {t("inventory.addLine")}
          </Button>
          <span className="text-sm">
            {t("inventory.total")}:{" "}
            <span className="tabular font-semibold">{formatTaka(total)}</span>
          </span>
        </div>
      </div>
      <Field label={t("ops.note")}>
        <Input name="note" maxLength={500} />
      </Field>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={place} onChange={(e) => setPlace(e.target.checked)} />
        {t("inventory.placeNow")}
      </label>
    </FormDialog>
  );
}

function PoDialog({
  propertyId,
  poId,
  onClose,
  canWrite,
  canPay,
}: {
  propertyId: string;
  poId: string | null;
  onClose: () => void;
  canWrite: boolean;
  canPay: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const write = useWrite();
  const [po, setPo] = React.useState<PurchaseOrder | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [receiving, setReceiving] = React.useState(false);
  const [cancelling, setCancelling] = React.useState(false);
  const [pending, startTransition] = React.useTransition();
  const base = `/properties/${propertyId}/inventory/purchase-orders/${poId}`;

  const load = React.useCallback(() => {
    if (!poId) return;
    apiGet<PurchaseOrder>(`/properties/${propertyId}/inventory/purchase-orders/${poId}`)
      .then(setPo)
      .catch(() => setError(t("forms.error")));
  }, [poId, propertyId, t]);
  React.useEffect(() => {
    setPo(null);
    setError(null);
    load();
  }, [load]);

  const place = () =>
    startTransition(async () => {
      if (!po) return;
      const res = await write(
        "POST",
        `${base}/place`,
        { expectedVersion: po.version },
        t("inventory.poPlaced"),
      );
      if (res.error) setError(res.error);
      else load();
    });

  const unit = (u: string) => lbl(UNIT_LABELS[u as StockUnit] ?? { en: u, bn: u }, locale);
  const receivable = po && (po.status === "ordered" || po.status === "partially_received");

  return (
    <>
      <Dialog open={poId !== null} onOpenChange={(o) => !o && onClose()}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {po?.code ?? t("inventory.po")}
              {po && (
                <StatusChip tone={STATUS_TONE[po.status]} dot>
                  {lbl(PO_STATUS_LABELS[po.status], locale)}
                </StatusChip>
              )}
            </DialogTitle>
            {po && (
              <DialogDescription>
                {po.supplier.name} · {businessDay(po.orderDate, locale)}
                {po.expectedDate &&
                  ` · ${t("inventory.expected")} ${businessDay(po.expectedDate, locale)}`}
              </DialogDescription>
            )}
          </DialogHeader>
          {po && (
            <div className="flex flex-col gap-4">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("inventory.item")}</TableHead>
                    <TableHead className="text-right">{t("inventory.ordered")}</TableHead>
                    <TableHead className="text-right">{t("inventory.received")}</TableHead>
                    <TableHead className="text-right">{t("inventory.unitCost")}</TableHead>
                    <TableHead className="text-right">{t("inventory.total")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {po.lines.map((l) => (
                    <TableRow key={l.id}>
                      <TableCell className="font-medium">{named(l.item, locale)}</TableCell>
                      <TableCell className="tabular text-right">
                        {formatQty(l.quantityMilli)} {unit(l.item.unit)}
                      </TableCell>
                      <TableCell className="tabular text-right">
                        {formatQty(l.receivedMilli)}
                      </TableCell>
                      <TableCell className="text-right">
                        <Money paisa={l.unitCostPaisa} />
                      </TableCell>
                      <TableCell className="text-right">
                        <Money paisa={l.lineTotalPaisa} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-4">
                <dt className="text-muted-foreground">{t("inventory.total")}</dt>
                <dd className="text-right font-medium">
                  <Money paisa={po.totalPaisa} />
                </dd>
                <dt className="text-muted-foreground">{t("inventory.receivedValue")}</dt>
                <dd className="text-right">
                  <Money paisa={po.receivedValuePaisa} />
                </dd>
                <dt className="text-muted-foreground">{t("inventory.paid")}</dt>
                <dd className="text-right">
                  <Money paisa={po.paidPaisa} />
                </dd>
                <dt className="text-muted-foreground">{t("inventory.due")}</dt>
                <dd className="text-right font-medium">
                  <Money paisa={po.duePaisa} />
                </dd>
              </dl>
              {po.note && <p className="text-sm text-muted-foreground">{po.note}</p>}
              {po.cancelReason && (
                <p className="text-sm text-danger">
                  {t("inventory.cancelledBecause", { reason: po.cancelReason })}
                </p>
              )}
            </div>
          )}
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          <DialogFooter className="flex-wrap gap-2">
            {po && canWrite && (po.status === "draft" || po.status === "ordered") && (
              <Button
                variant="ghost"
                className="mr-auto text-danger"
                onClick={() => setCancelling(true)}
              >
                {t("inventory.cancelOrder")}
              </Button>
            )}
            {po && canPay && po.status !== "draft" && po.status !== "cancelled" && (
              <Button asChild variant="outline">
                <Link href={`/expenses/expenses?pay=${po.id}`}>{t("inventory.paySupplier")}</Link>
              </Button>
            )}
            {po && canWrite && po.status === "draft" && (
              <Button onClick={place} disabled={pending}>
                {t("inventory.placeOrder")}
              </Button>
            )}
            {po && canWrite && receivable && (
              <Button onClick={() => setReceiving(true)}>{t("inventory.receive")}</Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {po && (
        <ReceiveDialog
          po={po}
          open={receiving}
          onOpenChange={setReceiving}
          unit={unit}
          onSubmit={async (body) => {
            const res = await write("POST", `${base}/receive`, body, t("inventory.receivedToast"));
            if (!res.error) load();
            return res.error;
          }}
        />
      )}
      <ReasonDialog
        open={cancelling}
        onOpenChange={setCancelling}
        title={t("inventory.cancelOrder")}
        submitLabel={t("inventory.cancelOrder")}
        onSubmit={async (reason) => {
          if (!po) return null;
          const res = await write(
            "POST",
            `${base}/cancel`,
            { reason, expectedVersion: po.version },
            t("inventory.poCancelled"),
          );
          if (!res.error) load();
          return res.error;
        }}
      />
    </>
  );
}

function ReceiveDialog({
  po,
  open,
  onOpenChange,
  unit,
  onSubmit,
}: {
  po: PurchaseOrder;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  unit: (u: string) => string;
  onSubmit: (body: unknown) => Promise<string | null>;
}) {
  const t = useT();
  const locale = useLocale();
  const open_ = po.lines.filter((l) => l.outstandingMilli > 0);
  const save = async (form: FormData) => {
    const lines = [];
    for (const l of open_) {
      const q = readQty(String(form.get(`qty-${l.id}`) ?? "0") || "0");
      if (Number.isNaN(q) || q < 0) return t("inventory.badQty");
      if (q === 0) continue;
      const costRaw = text(form, `cost-${l.id}`);
      const cost = costRaw === null ? l.unitCostPaisa : readTaka(costRaw);
      if (Number.isNaN(cost) || cost < 0) return t("inventory.badCost");
      lines.push({
        lineId: l.id,
        quantityMilli: q,
        ...(cost !== l.unitCostPaisa && { unitCostPaisa: cost }),
      });
    }
    if (!lines.length) return t("inventory.pickItems");
    return onSubmit({ expectedVersion: po.version, note: text(form, "note"), lines });
  };
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("inventory.receiveTitle", { code: po.code })}
      description={t("inventory.receiveHint")}
      submitLabel={t("inventory.receive")}
      onSubmit={save}
    >
      {open_.map((l) => (
        <div key={l.id} className="flex items-end gap-2">
          <div className="flex-1 pb-2 text-sm">
            <div className="font-medium">{named(l.item, locale)}</div>
            <div className="text-xs text-muted-foreground">
              {t("inventory.outstanding", {
                qty: `${formatQty(l.outstandingMilli)} ${unit(l.item.unit)}`,
              })}
            </div>
          </div>
          <Field label={t("inventory.received")} className="w-24">
            <Input
              name={`qty-${l.id}`}
              inputMode="decimal"
              defaultValue={formatQty(l.outstandingMilli)}
            />
          </Field>
          <Field label={t("inventory.unitCost")} className="w-28">
            <Input
              name={`cost-${l.id}`}
              inputMode="decimal"
              defaultValue={takaInput(l.unitCostPaisa)}
            />
          </Field>
        </div>
      ))}
      <Field label={t("ops.note")}>
        <Input name="note" maxLength={300} />
      </Field>
    </FormDialog>
  );
}
