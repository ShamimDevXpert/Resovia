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
import { PencilIcon, PlusIcon, TagsIcon } from "lucide-react";
import * as React from "react";
import { Field, FormDialog, text } from "@/components/rooms-rates/form";
import { useT } from "@/i18n/client";
import { Money, useWrite } from "../ops/kit";
import type { ExpenseCategory } from "../ops/types";

export function CategoriesScreen({
  propertyId,
  categories,
  canWrite,
}: {
  propertyId: string;
  categories: ExpenseCategory[];
  canWrite: boolean;
}) {
  const t = useT();
  const write = useWrite();
  const [editing, setEditing] = React.useState<ExpenseCategory | "new" | null>(null);
  const current = editing === "new" ? null : editing;

  const columns = React.useMemo<ColumnDef<ExpenseCategory, unknown>[]>(
    () => [
      {
        accessorKey: "name",
        header: t("expenses.category"),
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
        id: "month",
        header: t("expenses.thisMonth"),
        cell: ({ row }) => <Money paisa={row.original.thisMonthPaisa} />,
      },
      {
        accessorKey: "expenseCount",
        header: t("expenses.count"),
        cell: ({ row }) => <span className="tabular">{row.original.expenseCount}</span>,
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
            } satisfies ColumnDef<ExpenseCategory, unknown>,
          ]
        : []),
    ],
    [t, canWrite],
  );

  const save = async (form: FormData) => {
    const base = `/properties/${propertyId}/expense-categories`;
    const body = { name: text(form, "name"), nameBn: text(form, "nameBn") };
    const res = current
      ? await write(
          "PATCH",
          `${base}/${current.id}`,
          { ...body, isActive: form.get("isActive") === "on" },
          t("expenses.categorySaved"),
        )
      : await write("POST", base, body, t("expenses.categorySaved"));
    return res.error;
  };

  return (
    <div className="flex flex-col gap-4">
      {canWrite && (
        <div className="flex justify-end">
          <Button onClick={() => setEditing("new")}>
            <PlusIcon /> {t("expenses.addCategory")}
          </Button>
        </div>
      )}
      <Card className="p-4">
        <DataTable
          columns={columns}
          data={categories}
          getRowId={(c) => c.id}
          empty={<EmptyState icon={<TagsIcon />} title={t("expenses.noCategories")} />}
        />
      </Card>
      <FormDialog
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        title={current ? t("expenses.editCategory") : t("expenses.addCategory")}
        onSubmit={save}
      >
        <Field label={t("inventory.name")}>
          <Input name="name" required maxLength={60} defaultValue={current?.name} />
        </Field>
        <Field label={t("inventory.nameBn")}>
          <Input name="nameBn" maxLength={60} defaultValue={current?.nameBn ?? ""} />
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
