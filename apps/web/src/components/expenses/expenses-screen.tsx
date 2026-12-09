"use client";
import { RECEIPT_CONTENT_TYPES, RECEIPT_MAX_BYTES } from "@resovia/core/expenses";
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
  BanknoteIcon,
  BanIcon,
  LandmarkIcon,
  PaperclipIcon,
  PlusIcon,
  ReceiptIcon,
  UploadIcon,
  WalletIcon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { useToast } from "@/components/bookings/toast";
import { businessDay, drawerName } from "@/components/cashbox/format";
import { apiSend } from "@/components/rooms-rates/client-api";
import { Field, FormDialog, text } from "@/components/rooms-rates/form";
import { useLocale, useT } from "@/i18n/client";
import {
  Money,
  named,
  Pager,
  readTaka,
  ReasonDialog,
  useFilters,
  useTaka,
  useWrite,
} from "../ops/kit";
import type { Expense, ExpenseForm, Expenses } from "../ops/types";

export type ExpenseQuery = {
  from?: string;
  to?: string;
  categoryId?: string;
  paidFrom?: string;
  status?: string;
  q?: string;
};

type Receipt = { key: string; contentType: string };

/** Uploads a receipt photo or PDF to private storage and returns its key. */
async function uploadReceipt(
  propertyId: string,
  file: File,
): Promise<{ ok: true; receipt: Receipt } | { ok: false; message?: string }> {
  if (
    !(RECEIPT_CONTENT_TYPES as readonly string[]).includes(file.type) ||
    file.size > RECEIPT_MAX_BYTES
  )
    return { ok: false };
  const signed = await apiSend<{ key: string; uploadUrl: string }>(
    "POST",
    `/properties/${propertyId}/expense-receipts/upload-url`,
    { contentType: file.type, sizeBytes: file.size },
  );
  if (!signed.ok) return { ok: false, message: signed.message };
  const put = await fetch(signed.data.uploadUrl, {
    method: "PUT",
    body: file,
    headers: { "content-type": file.type },
  }).catch(() => null);
  if (!put?.ok) return { ok: false };
  return { ok: true, receipt: { key: signed.data.key, contentType: file.type } };
}

export function ExpensesScreen({
  propertyId,
  data,
  form,
  query,
  payPoId,
  canWrite,
}: {
  propertyId: string;
  data: Expenses;
  form: ExpenseForm | null;
  query: ExpenseQuery;
  payPoId: string | null;
  canWrite: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const formatTaka = useTaka();
  const setFilter = useFilters();
  const write = useWrite();
  const toast = useToast();
  const router = useRouter();
  const [adding, setAdding] = React.useState(Boolean(payPoId && form));
  const [voiding, setVoiding] = React.useState<Expense | null>(null);
  const fileRef = React.useRef<HTMLInputElement>(null);
  const attachTo = React.useRef<string | null>(null);

  const viewReceipt = async (id: string) => {
    const res = await fetch(`/api/v1/properties/${propertyId}/expenses/${id}/receipt`);
    if (!res.ok) return toast({ tone: "danger", text: t("expenses.receiptUnavailable") });
    const { url } = (await res.json()) as { url: string };
    window.open(url, "_blank", "noopener,noreferrer");
  };

  const attach = async (file: File) => {
    const id = attachTo.current;
    if (!id) return;
    const up = await uploadReceipt(propertyId, file);
    if (!up.ok) return toast({ tone: "danger", text: up.message ?? t("expenses.receiptRejected") });
    const res = await apiSend(
      "POST",
      `/properties/${propertyId}/expenses/${id}/receipt`,
      up.receipt,
    );
    if (!res.ok) return toast({ tone: "danger", text: res.message });
    toast({ tone: "success", text: t("expenses.receiptAttached") });
    router.refresh();
  };

  const columns = React.useMemo<ColumnDef<Expense, unknown>[]>(
    () => [
      {
        id: "date",
        header: t("expenses.date"),
        cell: ({ row }) => (
          <div className="flex flex-col whitespace-nowrap text-sm">
            <span>{businessDay(row.original.expenseDate, locale)}</span>
            <span className="text-xs text-muted-foreground">{row.original.code}</span>
          </div>
        ),
      },
      {
        id: "category",
        header: t("expenses.category"),
        cell: ({ row }) => named(row.original.category, locale),
      },
      {
        id: "description",
        header: t("expenses.description"),
        cell: ({ row }) => {
          const e = row.original;
          return (
            <div className="flex flex-col text-sm">
              <span className={e.status === "void" ? "line-through" : "font-medium"}>
                {e.description}
              </span>
              <span className="text-xs text-muted-foreground">
                {[e.supplier?.name, e.purchaseOrder?.code, e.reference].filter(Boolean).join(" · ")}
              </span>
            </div>
          );
        },
      },
      {
        id: "paidFrom",
        header: t("expenses.paidFrom"),
        cell: ({ row }) => {
          const e = row.original;
          return e.paidFrom === "bank" ? (
            t("expenses.bank")
          ) : (
            <span>
              {e.cashbox ? drawerName(e.cashbox, t("expenses.frontDesk")) : t("expenses.cash")}
            </span>
          );
        },
      },
      {
        id: "amount",
        header: t("expenses.amount"),
        cell: ({ row }) => (
          <Money
            paisa={row.original.amountPaisa}
            className={
              row.original.status === "void" ? "text-muted-foreground line-through" : "font-medium"
            }
          />
        ),
      },
      {
        id: "status",
        header: t("rooms.status"),
        cell: ({ row }) =>
          row.original.status === "void" ? (
            <StatusChip tone="neutral" title={row.original.voidReason ?? undefined}>
              {t("expenses.void")}
            </StatusChip>
          ) : (
            <StatusChip tone="success">{t("expenses.posted")}</StatusChip>
          ),
      },
      {
        id: "actions",
        header: "",
        enableSorting: false,
        cell: ({ row }) => {
          const e = row.original;
          return (
            <div className="flex justify-end gap-1">
              {e.hasReceipt ? (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t("expenses.viewReceipt")}
                  title={t("expenses.viewReceipt")}
                  onClick={() => viewReceipt(e.id)}
                >
                  <PaperclipIcon />
                </Button>
              ) : (
                canWrite &&
                e.status === "posted" && (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("expenses.attachReceipt")}
                    title={t("expenses.attachReceipt")}
                    onClick={() => {
                      attachTo.current = e.id;
                      fileRef.current?.click();
                    }}
                  >
                    <UploadIcon />
                  </Button>
                )
              )}
              {canWrite && e.status === "posted" && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t("expenses.voidAction")}
                  title={t("expenses.voidAction")}
                  onClick={() => setVoiding(e)}
                >
                  <BanIcon />
                </Button>
              )}
            </div>
          );
        },
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, locale, canWrite],
  );

  return (
    <div className="flex flex-col gap-4">
      <StatStrip
        items={[
          { label: t("expenses.total"), value: formatTaka(data.totalPaisa), icon: <WalletIcon /> },
          {
            label: t("expenses.fromCash"),
            value: formatTaka(data.cashPaisa),
            icon: <BanknoteIcon />,
          },
          {
            label: t("expenses.fromBank"),
            value: formatTaka(data.bankPaisa),
            icon: <LandmarkIcon />,
          },
        ]}
      />
      {data.byCategory.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {data.byCategory.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setFilter({ categoryId: query.categoryId === c.id ? null : c.id })}
              className={`rounded-full border px-3 py-1 text-sm ${query.categoryId === c.id ? "border-primary bg-primary/10 text-primary" : "bg-card"}`}
            >
              {named(c, locale)} · <span className="tabular">{formatTaka(c.amountPaisa)}</span>
            </button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-end gap-3">
        <Input
          type="date"
          aria-label={t("forms.from")}
          className="w-40"
          defaultValue={data.from}
          onChange={(e) => setFilter({ from: e.target.value })}
        />
        <Input
          type="date"
          aria-label={t("forms.to")}
          className="w-40"
          defaultValue={data.to}
          onChange={(e) => setFilter({ to: e.target.value })}
        />
        <NativeSelect
          aria-label={t("expenses.paidFrom")}
          className="w-36"
          value={query.paidFrom ?? ""}
          onChange={(e) => setFilter({ paidFrom: e.target.value })}
        >
          <option value="">{t("expenses.anyPayment")}</option>
          <option value="cashbox">{t("expenses.cash")}</option>
          <option value="bank">{t("expenses.bank")}</option>
        </NativeSelect>
        <NativeSelect
          aria-label={t("rooms.status")}
          className="w-36"
          value={query.status ?? "all"}
          onChange={(e) => setFilter({ status: e.target.value === "all" ? null : e.target.value })}
        >
          <option value="all">{t("forms.all")}</option>
          <option value="posted">{t("expenses.posted")}</option>
          <option value="void">{t("expenses.void")}</option>
        </NativeSelect>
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
            placeholder={t("expenses.search")}
            defaultValue={query.q}
            className="max-w-xs"
          />
        </form>
        {canWrite && form && (
          <Button onClick={() => setAdding(true)}>
            <PlusIcon /> {t("expenses.add")}
          </Button>
        )}
      </div>
      <Card className="p-4">
        <DataTable
          columns={columns}
          data={data.items}
          getRowId={(e) => e.id}
          empty={
            <EmptyState
              icon={<ReceiptIcon />}
              title={t("expenses.none")}
              description={t("expenses.noneHint")}
            />
          }
        />
      </Card>
      <Pager page={data.page} pageSize={data.pageSize} total={data.total} />
      <input
        ref={fileRef}
        type="file"
        accept={RECEIPT_CONTENT_TYPES.join(",")}
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void attach(f);
          e.target.value = "";
        }}
      />
      {form && (
        <AddExpenseDialog
          propertyId={propertyId}
          open={adding}
          onOpenChange={(o) => {
            setAdding(o);
            if (!o && payPoId) setFilter({ pay: null });
          }}
          form={form}
          payPoId={payPoId}
        />
      )}
      <ReasonDialog
        open={voiding !== null}
        onOpenChange={(o) => !o && setVoiding(null)}
        title={t("expenses.voidTitle", { code: voiding?.code ?? "" })}
        description={voiding?.paidFrom === "cashbox" ? t("expenses.voidCashHint") : undefined}
        submitLabel={t("expenses.voidAction")}
        onSubmit={async (reason) => {
          if (!voiding) return null;
          const res = await write(
            "POST",
            `/properties/${propertyId}/expenses/${voiding.id}/void`,
            { reason, expectedVersion: voiding.version },
            t("expenses.voided"),
          );
          return res.error;
        }}
      />
    </div>
  );
}

function AddExpenseDialog({
  propertyId,
  open,
  onOpenChange,
  form,
  payPoId,
}: {
  propertyId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  form: ExpenseForm;
  payPoId: string | null;
}) {
  const t = useT();
  const locale = useLocale();
  const formatTaka = useTaka();
  const write = useWrite();
  const payPo = form.purchaseOrders.find((p) => p.id === payPoId) ?? null;
  const [paidFrom, setPaidFrom] = React.useState<"cashbox" | "bank">(
    form.openDrawers.length ? "cashbox" : "bank",
  );
  const [supplierId, setSupplierId] = React.useState(payPo?.supplier.id ?? "");
  const [poId, setPoId] = React.useState(payPo?.id ?? "");
  React.useEffect(() => {
    if (!open) return;
    setPaidFrom(form.openDrawers.length ? "cashbox" : "bank");
    setSupplierId(payPo?.supplier.id ?? "");
    setPoId(payPo?.id ?? "");
  }, [open, form.openDrawers.length, payPo]);
  const po = form.purchaseOrders.find((p) => p.id === poId) ?? null;
  const orders = form.purchaseOrders.filter((p) => !supplierId || p.supplier.id === supplierId);
  const purchases = form.categories.find((c) => c.code === "purchases");

  const save = async (data: FormData) => {
    const amount = readTaka(text(data, "amount") ?? "");
    if (Number.isNaN(amount) || amount <= 0) return t("expenses.badAmount");
    let receipt: Receipt | null = null;
    const file = data.get("receipt");
    if (file instanceof File && file.size > 0) {
      const up = await uploadReceipt(propertyId, file);
      if (!up.ok) return up.message ?? t("expenses.receiptRejected");
      receipt = up.receipt;
    }
    const res = await write(
      "POST",
      `/properties/${propertyId}/expenses`,
      {
        expenseDate:
          paidFrom === "cashbox" ? form.today : (text(data, "expenseDate") ?? form.today),
        categoryId: text(data, "categoryId") ?? undefined,
        supplierId: supplierId || null,
        purchaseOrderId: poId || null,
        description: text(data, "description"),
        amountPaisa: amount,
        paidFrom,
        ...(paidFrom === "cashbox" && { cashboxId: text(data, "cashboxId") ?? undefined }),
        reference: paidFrom === "bank" ? text(data, "reference") : null,
        receipt,
      },
      t("expenses.recorded"),
    );
    return res.error;
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={po ? t("expenses.paySupplierTitle", { code: po.code }) : t("expenses.add")}
      description={po ? t("expenses.owed", { amount: formatTaka(po.owedPaisa) }) : undefined}
      onSubmit={save}
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label={t("expenses.paidFrom")}>
          <NativeSelect
            value={paidFrom}
            onChange={(e) => setPaidFrom(e.target.value as "cashbox" | "bank")}
          >
            <option value="cashbox" disabled={!form.openDrawers.length}>
              {t("expenses.cash")}
            </option>
            <option value="bank">{t("expenses.bank")}</option>
          </NativeSelect>
        </Field>
        {paidFrom === "cashbox" ? (
          <Field label={t("expenses.drawer")} hint={t("expenses.cashToday")}>
            <NativeSelect name="cashboxId">
              {form.openDrawers.map((d) => (
                <option key={d.id} value={d.id}>
                  {drawerName(d, t("expenses.frontDesk"))}
                </option>
              ))}
            </NativeSelect>
          </Field>
        ) : (
          <Field label={t("expenses.date")}>
            <Input name="expenseDate" type="date" max={form.today} defaultValue={form.today} />
          </Field>
        )}
      </div>
      {!form.openDrawers.length && (
        <p className="text-xs text-muted-foreground">{t("expenses.noDrawer")}</p>
      )}
      <div className="grid grid-cols-2 gap-3">
        <Field label={t("expenses.supplier")}>
          <NativeSelect
            value={supplierId}
            onChange={(e) => {
              setSupplierId(e.target.value);
              setPoId("");
            }}
          >
            <option value="">{t("forms.none")}</option>
            {form.suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label={t("expenses.purchaseOrder")}>
          <NativeSelect
            value={poId}
            onChange={(e) => {
              const next = form.purchaseOrders.find((p) => p.id === e.target.value);
              setPoId(e.target.value);
              if (next) setSupplierId(next.supplier.id);
            }}
            disabled={!orders.length}
          >
            <option value="">{t("forms.none")}</option>
            {orders.map((p) => (
              <option key={p.id} value={p.id}>
                {p.code} · {formatTaka(p.owedPaisa)}
              </option>
            ))}
          </NativeSelect>
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t("expenses.category")}>
          <NativeSelect
            key={po ? "po" : "free"}
            name="categoryId"
            defaultValue={po && purchases ? purchases.id : (form.categories[0]?.id ?? "")}
          >
            {form.categories.map((c) => (
              <option key={c.id} value={c.id}>
                {named(c, locale)}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label={t("expenses.amount")}>
          <Input
            key={po?.id ?? "none"}
            name="amount"
            inputMode="decimal"
            required
            defaultValue={po ? String(po.owedPaisa / 100) : ""}
          />
        </Field>
      </div>
      <Field label={t("expenses.description")}>
        <Input
          key={po?.id ?? "none"}
          name="description"
          required
          maxLength={200}
          defaultValue={
            po ? t("expenses.poPayment", { code: po.code, supplier: po.supplier.name }) : ""
          }
        />
      </Field>
      {paidFrom === "bank" && (
        <Field label={t("expenses.reference")} hint={t("expenses.referenceHint")}>
          <Input name="reference" maxLength={100} />
        </Field>
      )}
      <Field label={t("expenses.receipt")} hint={t("expenses.receiptHint")}>
        <Input name="receipt" type="file" accept={RECEIPT_CONTENT_TYPES.join(",")} />
      </Field>
    </FormDialog>
  );
}
