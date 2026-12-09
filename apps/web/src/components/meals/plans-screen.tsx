"use client";
import { MEAL_LABELS, MEALS } from "@resovia/core/meals";
import { Banner, Button, Card, DataTable, Input, StatusChip, type ColumnDef } from "@resovia/ui";
import { PencilIcon, PlusIcon } from "lucide-react";
import * as React from "react";
import { Field, FormDialog, takaInput, text } from "@/components/rooms-rates/form";
import { useLocale, useT } from "@/i18n/client";
import { lbl, Money, named, readTaka, useWrite } from "../ops/kit";
import type { MealPlan } from "../ops/types";

export function MealPlansScreen({
  propertyId,
  plans,
  canWrite,
}: {
  propertyId: string;
  plans: MealPlan[];
  canWrite: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const write = useWrite();
  const [editing, setEditing] = React.useState<MealPlan | "new" | null>(null);
  const current = editing === "new" ? null : editing;

  const columns = React.useMemo<ColumnDef<MealPlan, unknown>[]>(
    () => [
      {
        accessorKey: "code",
        header: t("meals.code"),
        cell: ({ row }) => <span className="font-mono font-medium">{row.original.code}</span>,
      },
      {
        accessorKey: "name",
        header: t("inventory.name"),
        cell: ({ row }) => named(row.original, locale),
      },
      {
        id: "meals",
        header: t("meals.meals"),
        cell: ({ row }) => {
          const p = row.original;
          const list = MEALS.filter((m) => p[m]).map((m) => lbl(MEAL_LABELS[m], locale));
          return <span className="text-sm">{list.join(", ") || t("meals.roomOnly")}</span>;
        },
      },
      {
        id: "price",
        header: t("meals.pricePerNight"),
        cell: ({ row }) =>
          row.original.included ? (
            <StatusChip tone="primary">{t("meals.included")}</StatusChip>
          ) : (
            <span className="text-sm">
              <Money paisa={row.original.priceAdultPaisa} /> / {t("meals.adult")}
              {row.original.priceChildPaisa > 0 && (
                <>
                  {" · "}
                  <Money paisa={row.original.priceChildPaisa} /> / {t("meals.child")}
                </>
              )}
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
            } satisfies ColumnDef<MealPlan, unknown>,
          ]
        : []),
    ],
    [t, locale, canWrite],
  );

  const save = async (form: FormData) => {
    const adult = readTaka(text(form, "adult") ?? "0");
    const child = readTaka(text(form, "child") ?? "0");
    if ([adult, child].some((n) => Number.isNaN(n) || n < 0)) return t("expenses.badAmount");
    const body = {
      code: text(form, "code")?.toUpperCase(),
      name: text(form, "name"),
      nameBn: text(form, "nameBn"),
      breakfast: form.get("breakfast") === "on",
      lunch: form.get("lunch") === "on",
      dinner: form.get("dinner") === "on",
      priceAdultPaisa: adult,
      priceChildPaisa: child,
      ...(current && { isActive: form.get("isActive") === "on" }),
    };
    const base = `/properties/${propertyId}/meals/plans`;
    const res = current
      ? await write("PATCH", `${base}/${current.id}`, body, t("meals.saved"))
      : await write("POST", base, body, t("meals.saved"));
    return res.error;
  };

  return (
    <div className="flex flex-col gap-4">
      <Banner tone="info">{t("meals.plansHint")}</Banner>
      {canWrite && (
        <div className="flex justify-end">
          <Button onClick={() => setEditing("new")}>
            <PlusIcon /> {t("meals.addPlan")}
          </Button>
        </div>
      )}
      <Card className="p-4">
        <DataTable columns={columns} data={plans} getRowId={(p) => p.id} />
      </Card>
      <FormDialog
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        title={current ? t("meals.editPlan") : t("meals.addPlan")}
        onSubmit={save}
      >
        <div className="grid grid-cols-3 gap-3">
          <Field label={t("meals.code")} hint={t("meals.codeHint")}>
            <Input
              name="code"
              required
              pattern="[A-Za-z0-9]{1,6}"
              maxLength={6}
              className="uppercase"
              defaultValue={current?.code}
            />
          </Field>
          <Field label={t("inventory.name")} className="col-span-2">
            <Input name="name" required maxLength={60} defaultValue={current?.name} />
          </Field>
        </div>
        <Field label={t("inventory.nameBn")}>
          <Input name="nameBn" maxLength={60} defaultValue={current?.nameBn ?? ""} />
        </Field>
        <fieldset className="flex flex-wrap gap-4 text-sm">
          <legend className="mb-1.5 font-medium">{t("meals.meals")}</legend>
          {MEALS.map((m) => (
            <label key={m} className="flex items-center gap-2">
              <input
                type="checkbox"
                name={m}
                defaultChecked={current ? current[m] : m === "breakfast"}
              />
              {lbl(MEAL_LABELS[m], locale)}
            </label>
          ))}
        </fieldset>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("meals.adultPrice")} hint={t("meals.zeroIncluded")}>
            <Input
              name="adult"
              inputMode="decimal"
              defaultValue={takaInput(current?.priceAdultPaisa ?? 0)}
            />
          </Field>
          <Field label={t("meals.childPrice")}>
            <Input
              name="child"
              inputMode="decimal"
              defaultValue={takaInput(current?.priceChildPaisa ?? 0)}
            />
          </Field>
        </div>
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
