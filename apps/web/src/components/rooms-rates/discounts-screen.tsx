"use client";
import { formatTaka } from "@resovia/core/money";
import {
  Banner,
  Button,
  Card,
  DataTable,
  EmptyState,
  Input,
  NativeSelect,
  StatusChip,
  type ColumnDef,
} from "@resovia/ui";
import { BadgePercentIcon, PencilIcon, PlusIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { useLocale, useT } from "@/i18n/client";
import { apiSend } from "./client-api";
import { all, checked, CheckboxPill, Field, FormDialog, int, taka, takaInput, text } from "./form";
import { formatDate, type Discount, type RoomType } from "./types";

export function DiscountsScreen({
  propertyId,
  discounts,
  roomTypes,
  canWrite,
}: {
  propertyId: string;
  discounts: Discount[];
  roomTypes: RoomType[];
  canWrite: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const bangla = locale === "bn";
  const router = useRouter();
  const [editing, setEditing] = React.useState<Discount | "new" | null>(null);
  const [type, setType] = React.useState<Discount["type"]>("percent");
  const current = editing === "new" ? null : editing;
  React.useEffect(() => {
    if (editing) setType(current?.type ?? "percent");
  }, [editing, current]);
  const typeName = React.useMemo(
    () => new Map(roomTypes.map((rt) => [rt.id, rt.name])),
    [roomTypes],
  );

  const columns = React.useMemo<ColumnDef<Discount, unknown>[]>(
    () => [
      {
        accessorKey: "name",
        header: t("discounts.name"),
        cell: ({ row }) => <span className="font-medium">{row.original.name}</span>,
      },
      {
        id: "value",
        header: t("discounts.value"),
        cell: ({ row }) => {
          const d = row.original;
          return (
            <span className="tabular font-medium">
              {d.type === "percent" ? `${d.value / 100}%` : formatTaka(d.value, { bangla })}
              {d.maxDiscountPaisa != null && (
                <span className="ml-1 text-xs text-muted-foreground">
                  ≤ {formatTaka(d.maxDiscountPaisa, { bangla })}
                </span>
              )}
            </span>
          );
        },
      },
      {
        id: "rules",
        header: t("discounts.minNights"),
        cell: ({ row }) => {
          const d = row.original;
          const window =
            d.validFrom || d.validTo
              ? `${d.validFrom ? formatDate(d.validFrom, locale) : "…"} – ${d.validTo ? formatDate(d.validTo, locale) : "…"}`
              : null;
          const types = d.roomTypeIds.length
            ? d.roomTypeIds.map((id) => typeName.get(id)).join(", ")
            : null;
          return (
            <div className="flex flex-col text-sm">
              <span>{t("rates.nights", { n: d.minNights })}+</span>
              {window && <span className="text-xs text-muted-foreground">{window}</span>}
              {types && <span className="text-xs text-muted-foreground">{types}</span>}
            </div>
          );
        },
      },
      {
        id: "how",
        header: t("discounts.auto"),
        cell: ({ row }) =>
          row.original.autoApply ? (
            <StatusChip tone="primary">{t("discounts.auto")}</StatusChip>
          ) : (
            <span className="text-sm text-muted-foreground">
              {t("discounts.codes")}: {row.original.promoCodeCount}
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
            } satisfies ColumnDef<Discount, unknown>,
          ]
        : []),
    ],
    [t, locale, bangla, typeName, canWrite],
  );

  const save = async (form: FormData): Promise<string | null> => {
    const rawValue = Number(String(form.get("value") ?? "0").replace(/[,৳%\s]/g, ""));
    const body = {
      name: text(form, "name"),
      type,
      value: Math.round(rawValue * 100),
      roomTypeIds: all(form, "roomTypeIds"),
      validFrom: text(form, "validFrom"),
      validTo: text(form, "validTo"),
      minNights: int(form, "minNights") ?? 1,
      maxDiscountPaisa: type === "percent" ? taka(form, "cap") : null,
      autoApply: checked(form, "autoApply"),
      isActive: checked(form, "isActive"),
    };
    const base = `/properties/${propertyId}/discounts`;
    const res = current
      ? await apiSend("PATCH", `${base}/${current.id}`, body)
      : await apiSend("POST", base, body);
    if (!res.ok) return res.message;
    router.refresh();
    return null;
  };

  const remove = async () => {
    if (!current || !window.confirm(t("forms.confirmDelete"))) return;
    const res = await apiSend("DELETE", `/properties/${propertyId}/discounts/${current.id}`);
    if (!res.ok) return window.alert(res.message);
    setEditing(null);
    router.refresh();
  };

  return (
    <div className="flex flex-col gap-4">
      <Banner tone="info">{t("discounts.noStack")}</Banner>
      {canWrite && (
        <div className="flex justify-end">
          <Button onClick={() => setEditing("new")}>
            <PlusIcon /> {t("discounts.add")}
          </Button>
        </div>
      )}
      <Card className="p-4">
        <DataTable
          columns={columns}
          data={discounts}
          getRowId={(d) => d.id}
          empty={
            <EmptyState
              icon={<BadgePercentIcon />}
              title={t("discounts.noDiscounts")}
              description={t("discounts.noDiscountsHint")}
            />
          }
        />
      </Card>
      <FormDialog
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
        title={current ? t("discounts.edit") : t("discounts.add")}
        onSubmit={save}
        extraAction={
          current && (
            <Button type="button" variant="ghost" className="mr-auto text-danger" onClick={remove}>
              {t("forms.delete")}
            </Button>
          )
        }
      >
        <Field label={t("discounts.name")}>
          <Input name="name" required minLength={2} defaultValue={current?.name} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("discounts.type")}>
            <NativeSelect
              value={type}
              onChange={(e) => setType(e.target.value as Discount["type"])}
            >
              <option value="percent">{t("discounts.percent")}</option>
              <option value="fixed">{t("discounts.fixed")}</option>
            </NativeSelect>
          </Field>
          <Field
            label={type === "percent" ? t("discounts.valuePercent") : t("discounts.valueFixed")}
          >
            <Input
              name="value"
              inputMode="decimal"
              required
              defaultValue={
                current
                  ? current.type === "percent"
                    ? String(current.value / 100)
                    : takaInput(current.value)
                  : ""
              }
            />
          </Field>
        </div>
        {type === "percent" && (
          <Field label={t("discounts.cap")}>
            <Input
              name="cap"
              inputMode="decimal"
              defaultValue={takaInput(current?.maxDiscountPaisa)}
            />
          </Field>
        )}
        <div className="grid grid-cols-3 gap-3">
          <Field label={t("discounts.minNights")}>
            <Input name="minNights" type="number" min={1} defaultValue={current?.minNights ?? 1} />
          </Field>
          <Field label={t("discounts.validFrom")}>
            <Input name="validFrom" type="date" defaultValue={current?.validFrom ?? ""} />
          </Field>
          <Field label={t("discounts.validTo")}>
            <Input name="validTo" type="date" defaultValue={current?.validTo ?? ""} />
          </Field>
        </div>
        {roomTypes.length > 0 && (
          <fieldset>
            <legend className="mb-1.5 text-sm font-medium">{t("discounts.roomTypes")}</legend>
            <div className="flex flex-wrap gap-2">
              {roomTypes.map((rt) => (
                <CheckboxPill
                  key={rt.id}
                  name="roomTypeIds"
                  value={rt.id}
                  defaultChecked={current?.roomTypeIds.includes(rt.id)}
                >
                  {rt.name}
                </CheckboxPill>
              ))}
            </div>
          </fieldset>
        )}
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            name="autoApply"
            className="mt-0.5"
            defaultChecked={current?.autoApply ?? false}
          />
          <span>
            {t("discounts.auto")}
            <span className="block text-xs text-muted-foreground">{t("discounts.autoHint")}</span>
          </span>
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="isActive" defaultChecked={current?.isActive ?? true} />
          {t("forms.active")}
        </label>
      </FormDialog>
    </div>
  );
}
