"use client";
import {
  ADJUST_REASON_LABELS,
  ADJUST_REASONS,
  DEPARTMENT_LABELS,
  DEPARTMENTS,
  formatQty,
  STOCK_UNITS,
  UNIT_LABELS,
  type StockUnit,
} from "@resovia/core/inventory";
import {
  Button,
  Card,
  DataTable,
  EmptyState,
  Input,
  NativeSelect,
  StatStrip,
  StatusChip,
  type ColumnDef,
} from "@resovia/ui";
import {
  AlertTriangleIcon,
  BoxesIcon,
  PackageXIcon,
  PencilIcon,
  PlusIcon,
  ScaleIcon,
  SendIcon,
  Trash2Icon,
  WalletIcon,
} from "lucide-react";
import * as React from "react";
import { Field, FormDialog, text } from "@/components/rooms-rates/form";
import { useLocale, useT } from "@/i18n/client";
import { lbl, Money, named, readQty, readTaka, useFilters, useTaka, useWrite } from "../ops/kit";
import type { StockItem, StockItems, Supplier } from "../ops/types";

export type ItemQuery = { q?: string; show?: string; category?: string };

const qtyOrNull = (form: FormData, key: string): number | null => {
  const v = text(form, key);
  return v === null ? null : readQty(v);
};

export function ItemsScreen({
  propertyId,
  data,
  suppliers,
  query,
  canWrite,
}: {
  propertyId: string;
  data: StockItems;
  suppliers: Supplier[];
  query: ItemQuery;
  canWrite: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const formatTaka = useTaka();
  const setFilter = useFilters();
  const [editing, setEditing] = React.useState<StockItem | "new" | null>(null);
  const [adjusting, setAdjusting] = React.useState<StockItem | null>(null);
  const [issuing, setIssuing] = React.useState(false);
  const unit = (u: string) => lbl(UNIT_LABELS[u as StockUnit] ?? { en: u, bn: u }, locale);

  const columns = React.useMemo<ColumnDef<StockItem, unknown>[]>(
    () => [
      {
        accessorKey: "name",
        header: t("inventory.item"),
        cell: ({ row }) => (
          <div className="flex flex-col">
            <span className="font-medium">{named(row.original, locale)}</span>
            {row.original.sku && (
              <span className="text-xs text-muted-foreground">{row.original.sku}</span>
            )}
          </div>
        ),
      },
      {
        accessorKey: "category",
        header: t("inventory.category"),
        cell: ({ row }) => row.original.category ?? "—",
      },
      {
        id: "onHand",
        header: t("inventory.onHand"),
        cell: ({ row }) => {
          const i = row.original;
          return (
            <div className="flex items-center gap-2">
              <span className="tabular font-medium">
                {formatQty(i.onHandMilli)} {unit(i.unit)}
              </span>
              {i.level !== "ok" && (
                <StatusChip tone={i.level === "out" ? "danger" : "warning"} dot>
                  {i.level === "out" ? t("inventory.out") : t("inventory.low")}
                </StatusChip>
              )}
            </div>
          );
        },
      },
      {
        id: "reorder",
        header: t("inventory.reorderLevel"),
        cell: ({ row }) =>
          row.original.reorderLevelMilli ? (
            <span className="tabular text-muted-foreground">
              {formatQty(row.original.reorderLevelMilli)}
            </span>
          ) : (
            "—"
          ),
      },
      {
        id: "cost",
        header: t("inventory.avgCost"),
        cell: ({ row }) => <Money paisa={row.original.avgCostPaisa} />,
      },
      {
        id: "value",
        header: t("inventory.value"),
        cell: ({ row }) => <Money paisa={row.original.valuePaisa} className="font-medium" />,
      },
      {
        id: "supplier",
        header: t("inventory.supplier"),
        cell: ({ row }) => (
          <span className="text-sm text-muted-foreground">
            {row.original.defaultSupplierName ?? "—"}
          </span>
        ),
      },
      ...(canWrite
        ? [
            {
              id: "actions",
              header: "",
              enableSorting: false,
              cell: ({ row }) => (
                <div className="flex justify-end gap-1">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("inventory.adjust")}
                    title={t("inventory.adjust")}
                    onClick={() => setAdjusting(row.original)}
                  >
                    <ScaleIcon />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("forms.edit")}
                    onClick={() => setEditing(row.original)}
                  >
                    <PencilIcon />
                  </Button>
                </div>
              ),
            } satisfies ColumnDef<StockItem, unknown>,
          ]
        : []),
    ],
    // `unit` only reads `locale`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, locale, canWrite],
  );

  const s = data.summary;
  return (
    <div className="flex flex-col gap-4">
      <StatStrip
        items={[
          { label: t("inventory.activeItems"), value: s.activeCount, icon: <BoxesIcon /> },
          { label: t("inventory.lowItems"), value: s.lowCount, icon: <AlertTriangleIcon /> },
          { label: t("inventory.outItems"), value: s.outCount, icon: <PackageXIcon /> },
          {
            label: t("inventory.stockValue"),
            value: formatTaka(s.stockValuePaisa),
            icon: <WalletIcon />,
          },
        ]}
      />
      <div className="flex flex-wrap items-end gap-3">
        <NativeSelect
          aria-label={t("inventory.show")}
          className="w-44"
          value={query.show ?? "active"}
          onChange={(e) => setFilter({ show: e.target.value === "active" ? null : e.target.value })}
        >
          <option value="active">{t("inventory.showActive")}</option>
          <option value="low">{t("inventory.showLow")}</option>
          <option value="inactive">{t("inventory.showInactive")}</option>
          <option value="all">{t("forms.all")}</option>
        </NativeSelect>
        {data.categories.length > 0 && (
          <NativeSelect
            aria-label={t("inventory.category")}
            className="w-44"
            value={query.category ?? ""}
            onChange={(e) => setFilter({ category: e.target.value })}
          >
            <option value="">{t("inventory.allCategories")}</option>
            {data.categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </NativeSelect>
        )}
        <form
          className="flex-1"
          onSubmit={(e) => {
            e.preventDefault();
            setFilter({ q: String(new FormData(e.currentTarget).get("q") ?? "").trim() });
          }}
        >
          <Input
            name="q"
            type="search"
            placeholder={t("inventory.search")}
            defaultValue={query.q}
            className="max-w-xs"
          />
        </form>
        {canWrite && (
          <div className="flex gap-2">
            <Button
              variant="outline"
              onClick={() => setIssuing(true)}
              disabled={!data.items.length}
            >
              <SendIcon /> {t("inventory.issue")}
            </Button>
            <Button onClick={() => setEditing("new")}>
              <PlusIcon /> {t("inventory.addItem")}
            </Button>
          </div>
        )}
      </div>
      <Card className="p-4">
        <DataTable
          columns={columns}
          data={data.items}
          getRowId={(i) => i.id}
          empty={
            <EmptyState
              icon={<BoxesIcon />}
              title={t("inventory.noItems")}
              description={t("inventory.noItemsHint")}
            />
          }
        />
      </Card>
      <ItemDialog
        propertyId={propertyId}
        item={editing === "new" ? null : editing}
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        suppliers={suppliers}
      />
      <AdjustDialog
        propertyId={propertyId}
        item={adjusting}
        onOpenChange={(o) => !o && setAdjusting(null)}
        unit={unit}
      />
      <IssueDialog
        propertyId={propertyId}
        open={issuing}
        onOpenChange={setIssuing}
        items={data.items.filter((i) => i.isActive && i.onHandMilli > 0)}
        unit={unit}
      />
    </div>
  );
}

function ItemDialog({
  propertyId,
  item,
  open,
  onOpenChange,
  suppliers,
}: {
  propertyId: string;
  item: StockItem | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  suppliers: Supplier[];
}) {
  const t = useT();
  const locale = useLocale();
  const write = useWrite();
  const save = async (form: FormData) => {
    const base = {
      name: text(form, "name"),
      nameBn: text(form, "nameBn"),
      sku: text(form, "sku"),
      category: text(form, "category"),
      unit: text(form, "unit"),
      reorderLevelMilli: qtyOrNull(form, "reorder"),
      defaultSupplierId: text(form, "supplierId"),
    };
    if (Number.isNaN(base.reorderLevelMilli)) return t("inventory.badQty");
    if (item) {
      const res = await write(
        "PATCH",
        `/properties/${propertyId}/inventory/items/${item.id}`,
        {
          ...base,
          isActive: form.get("isActive") === "on",
        },
        t("inventory.saved"),
      );
      return res.error;
    }
    const opening = qtyOrNull(form, "opening");
    if (Number.isNaN(opening)) return t("inventory.badQty");
    const openingCost = readTaka(text(form, "openingCost") ?? "0");
    if (Number.isNaN(openingCost) || openingCost < 0) return t("inventory.badCost");
    const res = await write(
      "POST",
      `/properties/${propertyId}/inventory/items`,
      {
        ...base,
        ...(opening ? { openingMilli: opening, openingUnitCostPaisa: openingCost } : {}),
      },
      t("inventory.saved"),
    );
    return res.error;
  };
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={item ? t("inventory.editItem") : t("inventory.addItem")}
      onSubmit={save}
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label={t("inventory.name")}>
          <Input name="name" required maxLength={100} defaultValue={item?.name} />
        </Field>
        <Field label={t("inventory.nameBn")}>
          <Input name="nameBn" maxLength={100} defaultValue={item?.nameBn ?? ""} />
        </Field>
      </div>
      <div className="grid grid-cols-3 gap-3">
        <Field label={t("inventory.unit")}>
          <NativeSelect name="unit" defaultValue={item?.unit ?? "pcs"}>
            {STOCK_UNITS.map((u) => (
              <option key={u} value={u}>
                {lbl(UNIT_LABELS[u], locale)}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label={t("inventory.category")}>
          <Input name="category" maxLength={40} defaultValue={item?.category ?? ""} />
        </Field>
        <Field label={t("inventory.sku")}>
          <Input name="sku" maxLength={40} defaultValue={item?.sku ?? ""} />
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t("inventory.reorderLevel")} hint={t("inventory.reorderHint")}>
          <Input
            name="reorder"
            inputMode="decimal"
            defaultValue={item?.reorderLevelMilli ? formatQty(item.reorderLevelMilli) : ""}
          />
        </Field>
        <Field label={t("inventory.supplier")}>
          <NativeSelect name="supplierId" defaultValue={item?.defaultSupplierId ?? ""}>
            <option value="">{t("forms.none")}</option>
            {suppliers
              .filter((s) => s.isActive || s.id === item?.defaultSupplierId)
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
          </NativeSelect>
        </Field>
      </div>
      {item ? (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="isActive" defaultChecked={item.isActive} />
          {t("forms.active")}
        </label>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("inventory.opening")} hint={t("inventory.openingHint")}>
            <Input name="opening" inputMode="decimal" />
          </Field>
          <Field label={t("inventory.unitCost")}>
            <Input name="openingCost" inputMode="decimal" />
          </Field>
        </div>
      )}
    </FormDialog>
  );
}

function AdjustDialog({
  propertyId,
  item,
  onOpenChange,
  unit,
}: {
  propertyId: string;
  item: StockItem | null;
  onOpenChange: (open: boolean) => void;
  unit: (u: string) => string;
}) {
  const t = useT();
  const locale = useLocale();
  const write = useWrite();
  const [mode, setMode] = React.useState<"set" | "delta">("set");
  React.useEffect(() => {
    if (item) setMode("set");
  }, [item]);
  const save = async (form: FormData) => {
    if (!item) return null;
    const qty = readQty(String(form.get("qty") ?? ""));
    if (Number.isNaN(qty)) return t("inventory.badQty");
    const res = await write(
      "POST",
      `/properties/${propertyId}/inventory/items/${item.id}/adjust`,
      {
        mode,
        quantityMilli: mode === "delta" ? -Math.abs(qty) : qty,
        reason: mode === "set" ? "count" : text(form, "reason"),
        note: text(form, "note"),
      },
      t("inventory.adjusted"),
    );
    return res.error;
  };
  return (
    <FormDialog
      open={item !== null}
      onOpenChange={onOpenChange}
      title={t("inventory.adjustTitle", { item: item ? named(item, locale) : "" })}
      description={
        item &&
        t("inventory.onHandNow", { qty: `${formatQty(item.onHandMilli)} ${unit(item.unit)}` })
      }
      onSubmit={save}
    >
      <Field label={t("inventory.adjustMode")}>
        <NativeSelect value={mode} onChange={(e) => setMode(e.target.value as "set" | "delta")}>
          <option value="set">{t("inventory.modeCount")}</option>
          <option value="delta">{t("inventory.modeWaste")}</option>
        </NativeSelect>
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label={mode === "set" ? t("inventory.countedQty") : t("inventory.lostQty")}>
          <Input name="qty" inputMode="decimal" required />
        </Field>
        {mode === "delta" && (
          <Field label={t("ops.reason")}>
            <NativeSelect name="reason" defaultValue="waste">
              {ADJUST_REASONS.filter((r) => r !== "count").map((r) => (
                <option key={r} value={r}>
                  {lbl(ADJUST_REASON_LABELS[r], locale)}
                </option>
              ))}
            </NativeSelect>
          </Field>
        )}
      </div>
      <Field label={t("ops.note")}>
        <Input name="note" maxLength={300} />
      </Field>
    </FormDialog>
  );
}

type IssueLine = { key: number; itemId: string; qty: string };

function IssueDialog({
  propertyId,
  open,
  onOpenChange,
  items,
  unit,
}: {
  propertyId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: StockItem[];
  unit: (u: string) => string;
}) {
  const t = useT();
  const locale = useLocale();
  const write = useWrite();
  const [lines, setLines] = React.useState<IssueLine[]>([]);
  const nextKey = React.useRef(1);
  React.useEffect(() => {
    if (open) setLines([{ key: 0, itemId: "", qty: "" }]);
  }, [open]);
  const byId = new Map(items.map((i) => [i.id, i]));
  const update = (key: number, patch: Partial<IssueLine>) =>
    setLines((all) => all.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const save = async (form: FormData) => {
    const picked = lines.filter((l) => l.itemId);
    if (!picked.length) return t("inventory.pickItems");
    const body = [];
    for (const l of picked) {
      const q = readQty(l.qty);
      if (Number.isNaN(q) || q <= 0) return t("inventory.badQty");
      body.push({ itemId: l.itemId, quantityMilli: q });
    }
    const res = await write(
      "POST",
      `/properties/${propertyId}/inventory/issues`,
      { department: text(form, "department"), note: text(form, "note"), lines: body },
      t("inventory.issued"),
    );
    return res.error;
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("inventory.issueTitle")}
      description={t("inventory.issueHint")}
      submitLabel={t("inventory.issue")}
      onSubmit={save}
    >
      <Field label={t("inventory.department")}>
        <NativeSelect name="department" defaultValue="kitchen">
          {DEPARTMENTS.map((d) => (
            <option key={d} value={d}>
              {lbl(DEPARTMENT_LABELS[d], locale)}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <div className="flex flex-col gap-2">
        {lines.map((l) => {
          const item = byId.get(l.itemId);
          return (
            <div key={l.key} className="flex items-end gap-2">
              <Field label={t("inventory.item")} className="flex-1">
                <NativeSelect
                  value={l.itemId}
                  onChange={(e) => update(l.key, { itemId: e.target.value })}
                >
                  <option value="">—</option>
                  {items.map((i) => (
                    <option key={i.id} value={i.id}>
                      {named(i, locale)} ({formatQty(i.onHandMilli)} {unit(i.unit)})
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <Field label={item ? unit(item.unit) : t("inventory.qty")} className="w-28">
                <Input
                  inputMode="decimal"
                  value={l.qty}
                  onChange={(e) => update(l.key, { qty: e.target.value })}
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
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="self-start"
          onClick={() =>
            setLines((all) => [...all, { key: nextKey.current++, itemId: "", qty: "" }])
          }
        >
          <PlusIcon /> {t("inventory.addLine")}
        </Button>
      </div>
      <Field label={t("ops.note")}>
        <Input name="note" maxLength={300} />
      </Field>
    </FormDialog>
  );
}
