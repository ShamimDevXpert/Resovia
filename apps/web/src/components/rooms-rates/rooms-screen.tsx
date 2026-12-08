"use client";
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
  BedSingleIcon,
  BrushIcon,
  CheckCircle2Icon,
  DoorOpenIcon,
  ListPlusIcon,
  PencilIcon,
  PlusIcon,
  UserIcon,
  WrenchIcon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { useT } from "@/i18n/client";
import { apiSend } from "./client-api";
import { checked, Field, FormDialog, int, text } from "./form";
import {
  BLOCK_REASONS,
  HK_STATUSES,
  HK_TONE,
  ROOM_STATUSES,
  STATUS_TONE,
  type Room,
  type RoomStatus,
  type RoomType,
} from "./types";

const STATUS_ICON: Record<RoomStatus, React.ReactNode> = {
  vacant_clean: <CheckCircle2Icon />,
  vacant_dirty: <BrushIcon />,
  occupied: <UserIcon />,
  out_of_order: <WrenchIcon />,
};

export function RoomsScreen({
  propertyId,
  rooms,
  roomTypes,
  canWrite,
}: {
  propertyId: string;
  rooms: Room[];
  roomTypes: RoomType[];
  canWrite: boolean;
}) {
  const t = useT();
  const router = useRouter();
  const [dialog, setDialog] = React.useState<"add" | "range" | Room | null>(null);
  const [typeFilter, setTypeFilter] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState<RoomStatus | "">("");
  const typeName = React.useMemo(
    () => new Map(roomTypes.map((rt) => [rt.id, rt.name])),
    [roomTypes],
  );
  const base = `/properties/${propertyId}`;

  const visible = rooms.filter(
    (r) =>
      (!typeFilter || r.roomTypeId === typeFilter) && (!statusFilter || r.status === statusFilter),
  );
  const active = rooms.filter((r) => r.isActive);

  const columns = React.useMemo<ColumnDef<Room, unknown>[]>(
    () => [
      {
        accessorKey: "number",
        header: t("rooms.number"),
        sortingFn: (a, b) =>
          a.original.number.localeCompare(b.original.number, "en", { numeric: true }),
        cell: ({ row }) => (
          <span className="inline-flex items-center gap-2 font-medium">
            <BedSingleIcon className="size-4 text-muted-foreground" />
            {row.original.number}
            {!row.original.isActive && (
              <StatusChip tone="neutral">{t("forms.inactive")}</StatusChip>
            )}
          </span>
        ),
      },
      {
        accessorKey: "floor",
        header: t("rooms.floor"),
        cell: ({ row }) => <span className="tabular">{row.original.floor ?? "—"}</span>,
      },
      {
        id: "type",
        accessorFn: (r) => typeName.get(r.roomTypeId) ?? "",
        header: t("rooms.type"),
      },
      {
        accessorKey: "status",
        header: t("rooms.status"),
        cell: ({ row }) => (
          <StatusChip tone={STATUS_TONE[row.original.status]} dot>
            {t(`rooms.statusLabels.${row.original.status}`)}
          </StatusChip>
        ),
      },
      {
        accessorKey: "housekeepingStatus",
        header: t("rooms.housekeeping"),
        cell: ({ row }) => (
          <StatusChip tone={HK_TONE[row.original.housekeepingStatus]} variant="plain" dot>
            {t(`rooms.hkLabels.${row.original.housekeepingStatus}`)}
          </StatusChip>
        ),
      },
      {
        id: "features",
        header: t("rooms.features").split(" (")[0],
        enableSorting: false,
        accessorFn: (r) => r.features.join(" "),
        cell: ({ row }) => (
          <span className="text-xs text-muted-foreground">{row.original.features.join(", ")}</span>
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
                  onClick={() => setDialog(row.original)}
                >
                  <PencilIcon />
                </Button>
              ),
            } satisfies ColumnDef<Room, unknown>,
          ]
        : []),
    ],
    [t, typeName, canWrite],
  );

  const bulk = async (selected: Room[], housekeepingStatus: "clean" | "dirty") => {
    const res = await apiSend("POST", `${base}/rooms/bulk-status`, {
      roomIds: selected.map((r) => r.id),
      housekeepingStatus,
    });
    if (!res.ok) window.alert(res.message);
    router.refresh();
  };

  const saveRoom = async (form: FormData): Promise<string | null> => {
    const room = typeof dialog === "object" ? dialog : null;
    const status = text(form, "status");
    const body = {
      roomTypeId: text(form, "roomTypeId"),
      number: text(form, "number"),
      floor: int(form, "floor"),
      features: (text(form, "features") ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
      notes: text(form, "notes"),
      ...(room
        ? {
            status: status === room.status || status === "occupied" ? undefined : status,
            housekeepingStatus: text(form, "housekeepingStatus"),
            isActive: checked(form, "isActive"),
            blockReason: text(form, "blockReason") ?? undefined,
          }
        : {}),
    };
    const res = room
      ? await apiSend("PATCH", `${base}/rooms/${room.id}`, body)
      : await apiSend("POST", `${base}/rooms`, body);
    if (!res.ok) return res.message;
    router.refresh();
    return null;
  };

  const saveRange = async (form: FormData): Promise<string | null> => {
    const res = await apiSend("POST", `${base}/rooms/bulk`, {
      roomTypeId: text(form, "roomTypeId"),
      floor: int(form, "floor"),
      from: int(form, "from"),
      to: int(form, "to"),
      prefix: text(form, "prefix") ?? undefined,
    });
    if (!res.ok) return res.message;
    router.refresh();
    return null;
  };

  const removeRoom = async () => {
    if (typeof dialog !== "object" || !dialog || !window.confirm(t("forms.confirmDelete"))) return;
    const res = await apiSend("DELETE", `${base}/rooms/${dialog.id}`);
    if (!res.ok) return window.alert(res.message);
    setDialog(null);
    router.refresh();
  };

  const editing = typeof dialog === "object" ? dialog : null;
  const typeSelect = (defaultValue?: string) => (
    <NativeSelect name="roomTypeId" required defaultValue={defaultValue ?? roomTypes[0]?.id}>
      {roomTypes.map((rt) => (
        <option key={rt.id} value={rt.id}>
          {rt.name}
        </option>
      ))}
    </NativeSelect>
  );

  return (
    <div className="flex flex-col gap-4">
      <StatStrip
        items={[
          { label: t("rooms.total"), value: active.length, icon: <DoorOpenIcon /> },
          ...ROOM_STATUSES.map((s) => ({
            label: t(`rooms.statusLabels.${s}`),
            value: active.filter((r) => r.status === s).length,
            icon: STATUS_ICON[s],
          })),
        ]}
      />

      <Card className="p-4">
        <DataTable
          columns={columns}
          data={visible}
          getRowId={(r) => r.id}
          searchPlaceholder={t("rooms.search")}
          selectable={canWrite}
          labels={{ selected: (n) => t("rooms.selected", { n }) }}
          bulkActions={(selected) => (
            <>
              <Button size="sm" variant="outline" onClick={() => bulk(selected, "clean")}>
                {t("rooms.markClean")}
              </Button>
              <Button size="sm" variant="outline" onClick={() => bulk(selected, "dirty")}>
                {t("rooms.markDirty")}
              </Button>
            </>
          )}
          toolbar={
            <div className="flex flex-wrap items-center gap-2">
              <NativeSelect
                aria-label={t("rooms.type")}
                className="h-9 w-44"
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value)}
              >
                <option value="">{t("rooms.allTypes")}</option>
                {roomTypes.map((rt) => (
                  <option key={rt.id} value={rt.id}>
                    {rt.name}
                  </option>
                ))}
              </NativeSelect>
              <NativeSelect
                aria-label={t("rooms.status")}
                className="h-9 w-44"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as RoomStatus | "")}
              >
                <option value="">{t("rooms.allStatuses")}</option>
                {ROOM_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {t(`rooms.statusLabels.${s}`)}
                  </option>
                ))}
              </NativeSelect>
              {canWrite && roomTypes.length > 0 && (
                <>
                  <Button size="sm" variant="outline" onClick={() => setDialog("range")}>
                    <ListPlusIcon /> {t("rooms.addRooms")}
                  </Button>
                  <Button size="sm" onClick={() => setDialog("add")}>
                    <PlusIcon /> {t("rooms.addRoom")}
                  </Button>
                </>
              )}
            </div>
          }
          empty={
            <EmptyState
              icon={<BedSingleIcon />}
              title={roomTypes.length ? t("rooms.noRooms") : t("rooms.noTypes")}
              description={roomTypes.length ? t("rooms.noRoomsHint") : t("rooms.noTypesHint")}
            />
          }
        />
      </Card>

      <FormDialog
        open={dialog === "add" || editing !== null}
        onOpenChange={(open) => !open && setDialog(null)}
        title={editing ? `${t("rooms.editRoom")} ${editing.number}` : t("rooms.addRoom")}
        onSubmit={saveRoom}
        extraAction={
          editing && (
            <Button
              type="button"
              variant="ghost"
              className="mr-auto text-danger"
              onClick={removeRoom}
            >
              {t("forms.delete")}
            </Button>
          )
        }
      >
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("rooms.number")}>
            <Input name="number" required maxLength={12} defaultValue={editing?.number} />
          </Field>
          <Field label={t("rooms.floor")}>
            <Input name="floor" type="number" defaultValue={editing?.floor ?? ""} />
          </Field>
        </div>
        <Field label={t("rooms.type")}>{typeSelect(editing?.roomTypeId)}</Field>
        {editing && (
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("rooms.status")}>
              <NativeSelect
                name="status"
                defaultValue={editing.status}
                disabled={editing.status === "occupied"}
              >
                {ROOM_STATUSES.filter((s) => s !== "occupied" || editing.status === "occupied").map(
                  (s) => (
                    <option key={s} value={s}>
                      {t(`rooms.statusLabels.${s}`)}
                    </option>
                  ),
                )}
              </NativeSelect>
            </Field>
            <Field label={t("rooms.housekeeping")}>
              <NativeSelect name="housekeepingStatus" defaultValue={editing.housekeepingStatus}>
                {HK_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {t(`rooms.hkLabels.${s}`)}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field label={t("rooms.reason")} className="col-span-2">
              <NativeSelect name="blockReason" defaultValue="maintenance">
                {BLOCK_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {t(`rooms.reasons.${r}`)}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          </div>
        )}
        <Field label={t("rooms.features")}>
          <Input name="features" defaultValue={editing?.features.join(", ")} />
        </Field>
        <Field label={t("rooms.notes")}>
          <Input name="notes" defaultValue={editing?.notes ?? ""} />
        </Field>
        {editing && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="isActive" defaultChecked={editing.isActive} />
            {t("forms.active")}
          </label>
        )}
      </FormDialog>

      <FormDialog
        open={dialog === "range"}
        onOpenChange={(open) => !open && setDialog(null)}
        title={t("rooms.addRooms")}
        onSubmit={saveRange}
      >
        <Field label={t("rooms.type")}>{typeSelect()}</Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("rooms.fromNumber")}>
            <Input name="from" type="number" min={0} required placeholder="101" />
          </Field>
          <Field label={t("rooms.toNumber")}>
            <Input name="to" type="number" min={0} required placeholder="110" />
          </Field>
          <Field label={t("rooms.floor")}>
            <Input name="floor" type="number" placeholder="1" />
          </Field>
          <Field label={t("rooms.prefix")}>
            <Input name="prefix" maxLength={4} />
          </Field>
        </div>
      </FormDialog>
    </div>
  );
}
