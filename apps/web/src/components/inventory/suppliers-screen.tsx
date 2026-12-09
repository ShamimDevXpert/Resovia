"use client";
import {
  Button,
  Card,
  DataTable,
  EmptyState,
  Input,
  StatusChip,
  type ColumnDef,
} from "@resovia/ui";
import { PencilIcon, PlusIcon, TruckIcon } from "lucide-react";
import * as React from "react";
import { Field, FormDialog, text } from "@/components/rooms-rates/form";
import { useT } from "@/i18n/client";
import { useWrite } from "../ops/kit";
import type { Supplier } from "../ops/types";

export function SuppliersScreen({
  propertyId,
  suppliers,
  canWrite,
}: {
  propertyId: string;
  suppliers: Supplier[];
  canWrite: boolean;
}) {
  const t = useT();
  const write = useWrite();
  const [editing, setEditing] = React.useState<Supplier | "new" | null>(null);
  const current = editing === "new" ? null : editing;

  const columns = React.useMemo<ColumnDef<Supplier, unknown>[]>(
    () => [
      {
        accessorKey: "name",
        header: t("inventory.supplier"),
        cell: ({ row }) => <span className="font-medium">{row.original.name}</span>,
      },
      {
        id: "contact",
        header: t("inventory.contact"),
        cell: ({ row }) => (
          <div className="flex flex-col text-sm">
            <span>{row.original.contactName ?? "—"}</span>
            {row.original.phone && (
              <span className="text-xs text-muted-foreground">{row.original.phone}</span>
            )}
          </div>
        ),
      },
      {
        accessorKey: "address",
        header: t("inventory.address"),
        cell: ({ row }) => (
          <span className="text-sm text-muted-foreground">{row.original.address ?? "—"}</span>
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
            } satisfies ColumnDef<Supplier, unknown>,
          ]
        : []),
    ],
    [t, canWrite],
  );

  const save = async (form: FormData) => {
    const body = {
      name: text(form, "name"),
      contactName: text(form, "contactName"),
      phone: text(form, "phone"),
      email: text(form, "email"),
      address: text(form, "address"),
      note: text(form, "note"),
      ...(current && { isActive: form.get("isActive") === "on" }),
    };
    const base = `/properties/${propertyId}/inventory/suppliers`;
    const res = current
      ? await write("PATCH", `${base}/${current.id}`, body, t("inventory.saved"))
      : await write("POST", base, body, t("inventory.saved"));
    return res.error;
  };

  return (
    <div className="flex flex-col gap-4">
      {canWrite && (
        <div className="flex justify-end">
          <Button onClick={() => setEditing("new")}>
            <PlusIcon /> {t("inventory.addSupplier")}
          </Button>
        </div>
      )}
      <Card className="p-4">
        <DataTable
          columns={columns}
          data={suppliers}
          getRowId={(s) => s.id}
          empty={
            <EmptyState
              icon={<TruckIcon />}
              title={t("inventory.noSuppliers")}
              description={t("inventory.noSuppliersHint")}
            />
          }
        />
      </Card>
      <FormDialog
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        title={current ? t("inventory.editSupplier") : t("inventory.addSupplier")}
        onSubmit={save}
      >
        <Field label={t("inventory.name")}>
          <Input name="name" required maxLength={100} defaultValue={current?.name} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("inventory.contactName")}>
            <Input name="contactName" maxLength={100} defaultValue={current?.contactName ?? ""} />
          </Field>
          <Field label={t("inventory.phone")}>
            <Input name="phone" type="tel" maxLength={30} defaultValue={current?.phone ?? ""} />
          </Field>
        </div>
        <Field label={t("inventory.email")}>
          <Input name="email" type="email" maxLength={200} defaultValue={current?.email ?? ""} />
        </Field>
        <Field label={t("inventory.address")}>
          <Input name="address" maxLength={300} defaultValue={current?.address ?? ""} />
        </Field>
        <Field label={t("ops.note")}>
          <Input name="note" maxLength={500} defaultValue={current?.note ?? ""} />
        </Field>
        {current && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="isActive" defaultChecked={current.isActive} />
            {t("forms.active")}
          </label>
        )}
      </FormDialog>
    </div>
  );
}
