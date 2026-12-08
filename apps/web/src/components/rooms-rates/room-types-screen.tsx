"use client";
import { formatTaka } from "@resovia/core/money";
import {
  Button,
  Card,
  DataTable,
  EmptyState,
  Input,
  StatusChip,
  type ColumnDef,
} from "@resovia/ui";
import { BedDoubleIcon, PencilIcon, PlusIcon, UsersIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { useLocale, useT } from "@/i18n/client";
import { apiSend } from "./client-api";
import { all, checked, CheckboxPill, Field, FormDialog, int, taka, takaInput, text } from "./form";
import { AMENITIES, type RoomType } from "./types";

export function RoomTypesScreen({
  propertyId,
  roomTypes,
  canWrite,
}: {
  propertyId: string;
  roomTypes: RoomType[];
  canWrite: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const [editing, setEditing] = React.useState<RoomType | "new" | null>(null);
  const bangla = locale === "bn";

  const columns = React.useMemo<ColumnDef<RoomType, unknown>[]>(
    () => [
      {
        accessorKey: "name",
        header: t("rooms.name"),
        cell: ({ row }) => (
          <div className="flex flex-col">
            <span className="font-medium">{row.original.name}</span>
            <span className="text-xs text-muted-foreground">{row.original.code}</span>
          </div>
        ),
      },
      {
        accessorKey: "roomCount",
        header: t("rooms.rooms"),
        cell: ({ row }) => <span className="tabular">{row.original.roomCount}</span>,
      },
      {
        id: "occupancy",
        header: t("rooms.occupancy"),
        cell: ({ row }) => (
          <span className="inline-flex items-center gap-1.5 tabular">
            <UsersIcon className="size-3.5 text-muted-foreground" />
            {row.original.maxOccupancy}
            <span className="text-xs text-muted-foreground">
              ({row.original.maxAdults}+{row.original.maxChildren})
            </span>
          </span>
        ),
      },
      {
        accessorKey: "baseRatePaisa",
        header: t("rooms.baseRate"),
        cell: ({ row }) => (
          <span className="tabular font-medium">
            {formatTaka(row.original.baseRatePaisa, { bangla })}
          </span>
        ),
      },
      {
        id: "amenities",
        header: t("rooms.amenities"),
        enableSorting: false,
        cell: ({ row }) => (
          <div className="flex max-w-72 flex-wrap gap-1">
            {row.original.amenities.slice(0, 4).map((a) => (
              <StatusChip key={a} tone="neutral">
                {amenityLabel(t, a)}
              </StatusChip>
            ))}
            {row.original.amenities.length > 4 && (
              <span className="text-xs text-muted-foreground">
                +{row.original.amenities.length - 4}
              </span>
            )}
          </div>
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
              enableSorting: false,
              header: "",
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
            } satisfies ColumnDef<RoomType, unknown>,
          ]
        : []),
    ],
    [t, bangla, canWrite],
  );

  const save = async (form: FormData): Promise<string | null> => {
    const body = {
      code: text(form, "code"),
      name: text(form, "name"),
      description: text(form, "description"),
      baseRatePaisa: taka(form, "baseRate") ?? 0,
      extraBedRatePaisa: taka(form, "extraBed") ?? 0,
      maxAdults: int(form, "maxAdults") ?? 2,
      maxChildren: int(form, "maxChildren") ?? 0,
      maxOccupancy: int(form, "maxOccupancy") ?? 2,
      bedType: text(form, "bedType"),
      sizeSqm: int(form, "sizeSqm"),
      amenities: all(form, "amenities"),
      isActive: checked(form, "isActive"),
    };
    const res =
      editing === "new"
        ? await apiSend("POST", `/properties/${propertyId}/room-types`, body)
        : await apiSend("PATCH", `/properties/${propertyId}/room-types/${editing!.id}`, body);
    if (!res.ok) return res.message;
    router.refresh();
    return null;
  };

  const remove = async () => {
    if (editing === "new" || !editing || !window.confirm(t("forms.confirmDelete"))) return;
    const res = await apiSend("DELETE", `/properties/${propertyId}/room-types/${editing.id}`);
    if (!res.ok) {
      window.alert(res.code === "room_type_in_use" ? t("rooms.typeInUse") : res.message);
      return;
    }
    setEditing(null);
    router.refresh();
  };

  const current = editing === "new" ? null : editing;
  return (
    <div className="flex flex-col gap-4">
      {canWrite && (
        <div className="flex justify-end">
          <Button onClick={() => setEditing("new")}>
            <PlusIcon /> {t("rooms.addType")}
          </Button>
        </div>
      )}
      <Card className="p-4">
        <DataTable
          columns={columns}
          data={roomTypes}
          getRowId={(r) => r.id}
          empty={
            <EmptyState
              icon={<BedDoubleIcon />}
              title={t("rooms.noTypes")}
              description={t("rooms.noTypesHint")}
            />
          }
        />
      </Card>

      <FormDialog
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
        title={current ? t("rooms.editType") : t("rooms.addType")}
        onSubmit={save}
        extraAction={
          current && (
            <Button type="button" variant="ghost" className="mr-auto text-danger" onClick={remove}>
              {t("forms.delete")}
            </Button>
          )
        }
      >
        <div className="grid grid-cols-3 gap-3">
          <Field label={t("rooms.code")}>
            <Input name="code" required maxLength={12} defaultValue={current?.code} />
          </Field>
          <Field label={t("rooms.name")} className="col-span-2">
            <Input name="name" required minLength={2} defaultValue={current?.name} />
          </Field>
        </div>
        <Field label={t("rooms.description")}>
          <Input name="description" defaultValue={current?.description ?? ""} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("rooms.baseRate")}>
            <Input
              name="baseRate"
              inputMode="decimal"
              required
              defaultValue={takaInput(current?.baseRatePaisa)}
            />
          </Field>
          <Field label={t("rooms.extraBed")}>
            <Input
              name="extraBed"
              inputMode="decimal"
              defaultValue={takaInput(current?.extraBedRatePaisa)}
            />
          </Field>
        </div>
        <div className="grid grid-cols-3 gap-3">
          <Field label={t("rooms.adults")}>
            <Input name="maxAdults" type="number" min={1} defaultValue={current?.maxAdults ?? 2} />
          </Field>
          <Field label={t("rooms.children")}>
            <Input
              name="maxChildren"
              type="number"
              min={0}
              defaultValue={current?.maxChildren ?? 0}
            />
          </Field>
          <Field label={t("rooms.occupancy")}>
            <Input
              name="maxOccupancy"
              type="number"
              min={1}
              defaultValue={current?.maxOccupancy ?? 2}
            />
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("rooms.bedType")}>
            <Input name="bedType" defaultValue={current?.bedType ?? ""} />
          </Field>
          <Field label={t("rooms.size")}>
            <Input name="sizeSqm" type="number" min={1} defaultValue={current?.sizeSqm ?? ""} />
          </Field>
        </div>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1.5 text-sm font-medium">{t("rooms.amenities")}</legend>
          <div className="flex flex-wrap gap-2">
            {AMENITIES.map((a) => (
              <CheckboxPill
                key={a}
                name="amenities"
                value={a}
                defaultChecked={current?.amenities.includes(a)}
              >
                {amenityLabel(t, a)}
              </CheckboxPill>
            ))}
          </div>
        </fieldset>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="isActive" defaultChecked={current?.isActive ?? true} />
          {t("forms.active")}
        </label>
      </FormDialog>
    </div>
  );
}

function amenityLabel(t: ReturnType<typeof useT>, key: string): string {
  return (AMENITIES as readonly string[]).includes(key)
    ? t(`rooms.amenityLabels.${key as (typeof AMENITIES)[number]}`)
    : key;
}
