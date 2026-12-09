"use client";
import {
  priceServiceSale,
  SERVICE_KIND_LABELS,
  SERVICE_KINDS,
  SERVICE_UNIT_LABELS,
  type ServiceKind,
  type ServiceUnit,
} from "@resovia/core/services";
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
  BanIcon,
  BanknoteIcon,
  BedDoubleIcon,
  ConciergeBellIcon,
  PlusIcon,
  WalletIcon,
} from "lucide-react";
import * as React from "react";
import { clock } from "@/components/cashbox/format";
import { Field, FormDialog, takaInput, text } from "@/components/rooms-rates/form";
import { useLocale, useT } from "@/i18n/client";
import {
  lbl,
  Money,
  named,
  Pager,
  readTaka,
  ReasonDialog,
  useFilters,
  useTaka,
  useWrite,
} from "../ops/kit";
import type { ServiceDesk, ServiceOrder, ServiceOrders } from "../ops/types";

export type SalesQuery = { from?: string; to?: string; kind?: string };

export function SalesScreen({
  propertyId,
  timeZone,
  data,
  desk,
  query,
  canWrite,
}: {
  propertyId: string;
  timeZone: string;
  data: ServiceOrders;
  desk: ServiceDesk | null;
  query: SalesQuery;
  canWrite: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const formatTaka = useTaka();
  const setFilter = useFilters();
  const write = useWrite();
  const [selling, setSelling] = React.useState(false);
  const [voiding, setVoiding] = React.useState<ServiceOrder | null>(null);

  const columns = React.useMemo<ColumnDef<ServiceOrder, unknown>[]>(
    () => [
      {
        id: "time",
        header: t("ops.when"),
        cell: ({ row }) => (
          <div className="flex flex-col whitespace-nowrap text-sm">
            <span>{clock(row.original.createdAt, timeZone, locale)}</span>
            <span className="text-xs text-muted-foreground">{row.original.code}</span>
          </div>
        ),
      },
      {
        id: "service",
        header: t("services.service"),
        cell: ({ row }) => {
          const o = row.original;
          return (
            <div className="flex flex-col text-sm">
              <span className={o.status === "void" ? "line-through" : "font-medium"}>
                {o.name}
                {o.quantity > 1 && ` × ${o.quantity}`}
              </span>
              <span className="text-xs text-muted-foreground">
                {lbl(SERVICE_KIND_LABELS[o.kind as ServiceKind], locale)}
                {o.note && ` · ${o.note}`}
              </span>
            </div>
          );
        },
      },
      {
        id: "guest",
        header: t("services.guest"),
        cell: ({ row }) => {
          const o = row.original;
          return (
            <span className="text-sm">
              {[o.room && `${t("services.room")} ${o.room.number}`, o.guestName]
                .filter(Boolean)
                .join(" · ") || "—"}
            </span>
          );
        },
      },
      {
        id: "settle",
        header: t("services.settle"),
        cell: ({ row }) =>
          row.original.settleMethod === "folio" ? (
            <StatusChip tone="info">{t("services.toFolio")}</StatusChip>
          ) : (
            <StatusChip tone="success">{t("services.cash")}</StatusChip>
          ),
      },
      {
        id: "total",
        header: t("services.total"),
        cell: ({ row }) => (
          <Money
            paisa={row.original.totalPaisa}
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
          ) : null,
      },
      ...(canWrite
        ? [
            {
              id: "actions",
              header: "",
              enableSorting: false,
              cell: ({ row }) =>
                row.original.canVoid ? (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("expenses.voidAction")}
                    title={t("expenses.voidAction")}
                    onClick={() => setVoiding(row.original)}
                  >
                    <BanIcon />
                  </Button>
                ) : null,
            } satisfies ColumnDef<ServiceOrder, unknown>,
          ]
        : []),
    ],
    [t, locale, timeZone, canWrite],
  );

  return (
    <div className="flex flex-col gap-4">
      <StatStrip
        items={[
          {
            label: t("services.salesTotal"),
            value: formatTaka(data.totalPaisa),
            icon: <WalletIcon />,
          },
          {
            label: t("services.toFolio"),
            value: formatTaka(data.folioPaisa),
            icon: <BedDoubleIcon />,
          },
          { label: t("services.cash"), value: formatTaka(data.cashPaisa), icon: <BanknoteIcon /> },
          ...data.byKind.map((k) => ({
            label: lbl(SERVICE_KIND_LABELS[k.kind as ServiceKind], locale),
            value: `${k.count} · ${formatTaka(k.totalPaisa)}`,
          })),
        ]}
      />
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
          aria-label={t("services.kind")}
          className="w-40"
          value={query.kind ?? ""}
          onChange={(e) => setFilter({ kind: e.target.value })}
        >
          <option value="">{t("services.allKinds")}</option>
          {SERVICE_KINDS.map((k) => (
            <option key={k} value={k}>
              {lbl(SERVICE_KIND_LABELS[k], locale)}
            </option>
          ))}
        </NativeSelect>
        <div className="flex-1" />
        {canWrite && desk && (
          <Button onClick={() => setSelling(true)} disabled={!desk.services.length}>
            <PlusIcon /> {t("services.sell")}
          </Button>
        )}
      </div>
      {canWrite && desk && !desk.services.length && (
        <p className="text-sm text-muted-foreground">{t("services.noPriceList")}</p>
      )}
      <Card className="p-4">
        <DataTable
          columns={columns}
          data={data.items}
          getRowId={(o) => o.id}
          empty={<EmptyState icon={<ConciergeBellIcon />} title={t("services.noSales")} />}
        />
      </Card>
      <Pager page={data.page} pageSize={data.pageSize} total={data.total} />
      {desk && (
        <SellDialog propertyId={propertyId} open={selling} onOpenChange={setSelling} desk={desk} />
      )}
      <ReasonDialog
        open={voiding !== null}
        onOpenChange={(o) => !o && setVoiding(null)}
        title={t("services.voidTitle", { code: voiding?.code ?? "" })}
        description={
          voiding?.settleMethod === "folio"
            ? t("services.voidFolioHint")
            : t("services.voidCashHint")
        }
        submitLabel={t("expenses.voidAction")}
        onSubmit={async (reason) => {
          if (!voiding) return null;
          const res = await write(
            "POST",
            `/properties/${propertyId}/services/orders/${voiding.id}/void`,
            { reason, expectedVersion: voiding.version },
            t("services.voided"),
          );
          return res.error;
        }}
      />
    </div>
  );
}

function SellDialog({
  propertyId,
  open,
  onOpenChange,
  desk,
}: {
  propertyId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  desk: ServiceDesk;
}) {
  const t = useT();
  const locale = useLocale();
  const formatTaka = useTaka();
  const write = useWrite();
  const [serviceId, setServiceId] = React.useState("");
  const [qty, setQty] = React.useState("1");
  const [price, setPrice] = React.useState("");
  const [settle, setSettle] = React.useState<"folio" | "cash">("folio");
  const [stay, setStay] = React.useState("");
  React.useEffect(() => {
    if (!open) return;
    const first = desk.services[0];
    setServiceId(first?.id ?? "");
    setPrice(takaInput(first?.pricePaisa));
    setQty("1");
    setSettle(desk.inHouse.length ? "folio" : "cash");
    setStay("");
  }, [open, desk]);
  const service = desk.services.find((s) => s.id === serviceId);
  const unitPrice = readTaka(price || "0");
  const quantity = Math.round(Number(qty));
  const priced =
    service && !Number.isNaN(unitPrice) && unitPrice >= 0 && quantity >= 1 && quantity <= 999
      ? priceServiceSale(
          {
            unitPricePaisa: unitPrice,
            quantity,
            serviceCharge: service.serviceCharge,
            vat: service.vat,
          },
          desk.rates,
        )
      : null;

  const save = async (form: FormData) => {
    if (!service) return t("services.pickService");
    if (Number.isNaN(unitPrice) || unitPrice < 0) return t("expenses.badAmount");
    if (!(quantity >= 1 && quantity <= 999)) return t("services.badQty");
    const [bookingId, roomId] = stay ? stay.split(":") : [null, null];
    if (settle === "folio" && !bookingId) return t("services.pickRoom");
    const res = await write(
      "POST",
      `/properties/${propertyId}/services/orders`,
      {
        serviceId: service.id,
        quantity,
        ...(unitPrice !== service.pricePaisa && { unitPricePaisa: unitPrice }),
        settleMethod: settle,
        bookingId,
        roomId,
        guestName: settle === "cash" && !bookingId ? text(form, "guestName") : null,
        note: text(form, "note"),
      },
      settle === "folio" ? t("services.postedToFolio") : t("services.paidCash"),
    );
    return res.error;
  };

  return (
    <FormDialog open={open} onOpenChange={onOpenChange} title={t("services.sell")} onSubmit={save}>
      <Field label={t("services.service")}>
        <NativeSelect
          value={serviceId}
          onChange={(e) => {
            const s = desk.services.find((x) => x.id === e.target.value);
            setServiceId(e.target.value);
            setPrice(takaInput(s?.pricePaisa));
          }}
        >
          {SERVICE_KINDS.map((k) => {
            const list = desk.services.filter((s) => s.kind === k);
            return list.length ? (
              <optgroup key={k} label={lbl(SERVICE_KIND_LABELS[k], locale)}>
                {list.map((s) => (
                  <option key={s.id} value={s.id}>
                    {named(s, locale)} · {formatTaka(s.pricePaisa)} /{" "}
                    {lbl(
                      SERVICE_UNIT_LABELS[s.unit as ServiceUnit] ?? { en: s.unit, bn: s.unit },
                      locale,
                    )}
                  </option>
                ))}
              </optgroup>
            ) : null;
          })}
        </NativeSelect>
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t("services.quantity")}>
          <Input
            type="number"
            min={1}
            max={999}
            value={qty}
            onChange={(e) => setQty(e.target.value)}
          />
        </Field>
        <Field label={t("services.unitPrice")}>
          <Input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
        </Field>
      </div>
      <Field label={t("services.settle")}>
        <NativeSelect
          value={settle}
          onChange={(e) => setSettle(e.target.value as "folio" | "cash")}
        >
          <option value="folio" disabled={!desk.inHouse.length}>
            {t("services.toFolio")}
          </option>
          <option value="cash" disabled={!desk.cashboxOpen}>
            {t("services.cash")}
          </option>
        </NativeSelect>
      </Field>
      {!desk.cashboxOpen && (
        <p className="text-xs text-muted-foreground">{t("services.drawerClosed")}</p>
      )}
      <Field label={t("services.room")}>
        <NativeSelect
          value={stay}
          onChange={(e) => setStay(e.target.value)}
          required={settle === "folio"}
        >
          <option value="">{settle === "folio" ? "—" : t("services.walkIn")}</option>
          {desk.inHouse.map((r) => (
            <option key={`${r.bookingId}:${r.roomId}`} value={`${r.bookingId}:${r.roomId}`}>
              {r.roomNumber} · {r.guestName}
            </option>
          ))}
        </NativeSelect>
      </Field>
      {settle === "cash" && !stay && (
        <Field label={t("services.guestName")}>
          <Input name="guestName" maxLength={100} />
        </Field>
      )}
      <Field label={t("ops.note")}>
        <Input name="note" maxLength={300} />
      </Field>
      {priced && (
        <dl className="grid grid-cols-2 gap-y-1 rounded-lg bg-muted/50 p-3 text-sm">
          <dt className="text-muted-foreground">{t("services.amount")}</dt>
          <dd className="tabular text-right">{formatTaka(priced.amount)}</dd>
          {priced.serviceCharge > 0 && (
            <>
              <dt className="text-muted-foreground">{t("services.serviceCharge")}</dt>
              <dd className="tabular text-right">{formatTaka(priced.serviceCharge)}</dd>
            </>
          )}
          {priced.vat > 0 && (
            <>
              <dt className="text-muted-foreground">{t("services.vat")}</dt>
              <dd className="tabular text-right">{formatTaka(priced.vat)}</dd>
            </>
          )}
          <dt className="font-medium">{t("services.total")}</dt>
          <dd className="tabular text-right font-semibold">{formatTaka(priced.total)}</dd>
        </dl>
      )}
    </FormDialog>
  );
}
