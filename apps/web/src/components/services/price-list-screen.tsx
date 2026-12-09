"use client";
import {
  SERVICE_KIND_LABELS,
  SERVICE_KINDS,
  SERVICE_UNIT_LABELS,
  SERVICE_UNITS,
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
  StatusChip,
  type ColumnDef,
} from "@resovia/ui";
import { ConciergeBellIcon, PencilIcon, PlusIcon } from "lucide-react";
import * as React from "react";
import { Field, FormDialog, takaInput, text } from "@/components/rooms-rates/form";
import { useLocale, useT } from "@/i18n/client";
import { lbl, Money, readTaka, useWrite } from "../ops/kit";
import type { ServiceItem } from "../ops/types";

export function PriceListScreen({
  propertyId,
  services,
  canWrite,
}: {
  propertyId: string;
  services: ServiceItem[];
  canWrite: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const write = useWrite();
  const [editing, setEditing] = React.useState<ServiceItem | "new" | null>(null);
  const current = editing === "new" ? null : editing;

  const columns = React.useMemo<ColumnDef<ServiceItem, unknown>[]>(
    () => [
      {
        accessorKey: "name",
        header: t("services.service"),
        cell: ({ row }) => (
          <div className="flex flex-col">
            <span className="font-medium">{row.original.name}</span>
            {row.original.nameBn && (
              <span className="text-xs text-muted-foreground">{row.original.nameBn}</span>
            )}
          </div>
        ),
      },
      {
        id: "kind",
        header: t("services.kind"),
        cell: ({ row }) => lbl(SERVICE_KIND_LABELS[row.original.kind as ServiceKind], locale),
      },
      {
        id: "price",
        header: t("services.unitPrice"),
        cell: ({ row }) => (
          <span>
            <Money paisa={row.original.pricePaisa} className="font-medium" />
            <span className="text-xs text-muted-foreground">
              {" "}
              /{" "}
              {lbl(
                SERVICE_UNIT_LABELS[row.original.unit as ServiceUnit] ?? {
                  en: row.original.unit,
                  bn: row.original.unit,
                },
                locale,
              )}
            </span>
          </span>
        ),
      },
      {
        id: "tax",
        header: t("services.taxes"),
        cell: ({ row }) => (
          <span className="text-sm text-muted-foreground">
            {[
              row.original.serviceCharge && t("services.serviceCharge"),
              row.original.vat && t("services.vat"),
            ]
              .filter(Boolean)
              .join(" + ") || t("forms.none")}
          </span>
        ),
      },
      {
        accessorKey: "isActive",
        header: t("rooms.status"),
        cell: ({ row }) => (
          <StatusChip tone={row.original.isActive ? "success" : "neutral"} dot>
            {row.original.isActive ? t("forms.active") : t("forms.inactive")}
          </StatusChip>
        ),
      },
      ...(canWrite
        ? [
            {
              id: "actions",
              header: "",
              enableSorting: false,
              cell: ({ row }) => (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t("forms.edit")}
                  onClick={() => setEditing(row.original)}
                >
                  <PencilIcon />
                </Button>
              ),
            } satisfies ColumnDef<ServiceItem, unknown>,
          ]
        : []),
    ],
    [t, locale, canWrite],
  );

  const save = async (form: FormData) => {
    const price = readTaka(text(form, "price") ?? "");
    if (Number.isNaN(price) || price < 0) return t("expenses.badAmount");
    const body = {
      kind: text(form, "kind"),
      name: text(form, "name"),
      nameBn: text(form, "nameBn"),
      unit: text(form, "unit"),
      pricePaisa: price,
      serviceCharge: form.get("serviceCharge") === "on",
      vat: form.get("vat") === "on",
      ...(current && { isActive: form.get("isActive") === "on" }),
    };
    const base = `/properties/${propertyId}/services/items`;
    const res = current
      ? await write("PATCH", `${base}/${current.id}`, body, t("services.saved"))
      : await write("POST", base, body, t("services.saved"));
    return res.error;
  };

  return (
    <div className="flex flex-col gap-4">
      {canWrite && (
        <div className="flex justify-end">
          <Button onClick={() => setEditing("new")}>
            <PlusIcon /> {t("services.addService")}
          </Button>
        </div>
      )}
      <Card className="p-4">
        <DataTable
          columns={columns}
          data={services}
          getRowId={(s) => s.id}
          empty={
            <EmptyState
              icon={<ConciergeBellIcon />}
              title={t("services.noServices")}
              description={t("services.noServicesHint")}
            />
          }
        />
      </Card>
      <FormDialog
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        title={current ? t("services.editService") : t("services.addService")}
        onSubmit={save}
      >
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("inventory.name")}>
            <Input name="name" required maxLength={80} defaultValue={current?.name} />
          </Field>
          <Field label={t("inventory.nameBn")}>
            <Input name="nameBn" maxLength={80} defaultValue={current?.nameBn ?? ""} />
          </Field>
        </div>
        <div className="grid grid-cols-3 gap-3">
          <Field label={t("services.kind")}>
            <NativeSelect name="kind" defaultValue={current?.kind ?? "laundry"}>
              {SERVICE_KINDS.map((k) => (
                <option key={k} value={k}>
                  {lbl(SERVICE_KIND_LABELS[k], locale)}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label={t("services.unitPrice")}>
            <Input
              name="price"
              inputMode="decimal"
              required
              defaultValue={takaInput(current?.pricePaisa)}
            />
          </Field>
          <Field label={t("services.per")}>
            <NativeSelect name="unit" defaultValue={current?.unit ?? "item"}>
              {SERVICE_UNITS.map((u) => (
                <option key={u} value={u}>
                  {lbl(SERVICE_UNIT_LABELS[u], locale)}
                </option>
              ))}
            </NativeSelect>
          </Field>
        </div>
        <div className="flex flex-wrap gap-4 text-sm">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              name="serviceCharge"
              defaultChecked={current?.serviceCharge ?? true}
            />
            {t("services.serviceCharge")}
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" name="vat" defaultChecked={current?.vat ?? true} />
            {t("services.vat")}
          </label>
          {current && (
            <label className="flex items-center gap-2">
              <input type="checkbox" name="isActive" defaultChecked={current.isActive} />
              {t("forms.active")}
            </label>
          )}
        </div>
      </FormDialog>
    </div>
  );
}
