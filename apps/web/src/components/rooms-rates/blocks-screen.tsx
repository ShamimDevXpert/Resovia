"use client";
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
import { CalendarCheckIcon, PencilIcon, PlusIcon, WrenchIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { useLocale, useT } from "@/i18n/client";
import { apiSend } from "./client-api";
import { Field, FormDialog, text } from "./form";
import { BLOCK_REASONS, formatDate, type Room, type RoomBlock, type RoomType } from "./types";

type Row = RoomBlock & { roomNumber: string; roomTypeName: string; current: boolean };

export function BlocksScreen({
  propertyId,
  blocks,
  rooms,
  roomTypes,
  today,
  canWrite,
}: {
  propertyId: string;
  blocks: RoomBlock[];
  rooms: Room[];
  roomTypes: RoomType[];
  today: string;
  canWrite: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const [editing, setEditing] = React.useState<Row | "new" | null>(null);
  const base = `/properties/${propertyId}`;

  const rows = React.useMemo<Row[]>(() => {
    const roomById = new Map(rooms.map((r) => [r.id, r]));
    const typeById = new Map(roomTypes.map((rt) => [rt.id, rt.name]));
    return blocks.map((b) => {
      const room = roomById.get(b.roomId);
      return {
        ...b,
        roomNumber: room?.number ?? "?",
        roomTypeName: room ? (typeById.get(room.roomTypeId) ?? "") : "",
        current: b.startDate <= today && (b.endDate === null || b.endDate > today),
      };
    });
  }, [blocks, rooms, roomTypes, today]);

  const endNow = React.useCallback(
    async (row: Row) => {
      const res =
        row.startDate >= today
          ? await apiSend("DELETE", `${base}/room-blocks/${row.id}`)
          : await apiSend("PATCH", `${base}/room-blocks/${row.id}`, { endDate: today });
      if (!res.ok) window.alert(res.message);
      router.refresh();
    },
    [base, today, router],
  );

  const columns = React.useMemo<ColumnDef<Row, unknown>[]>(
    () => [
      {
        accessorKey: "roomNumber",
        header: t("rooms.number"),
        cell: ({ row }) => (
          <div className="flex flex-col">
            <span className="font-medium">{row.original.roomNumber}</span>
            <span className="text-xs text-muted-foreground">{row.original.roomTypeName}</span>
          </div>
        ),
      },
      {
        accessorKey: "startDate",
        header: t("rooms.start"),
        cell: ({ row }) => formatDate(row.original.startDate, locale),
      },
      {
        accessorKey: "endDate",
        header: t("rooms.end"),
        cell: ({ row }) =>
          row.original.endDate ? (
            formatDate(row.original.endDate, locale)
          ) : (
            <span className="text-muted-foreground">{t("forms.openEnded")}</span>
          ),
      },
      {
        accessorKey: "reason",
        header: t("rooms.reason"),
        cell: ({ row }) => (
          <StatusChip tone={row.original.current ? "danger" : "warning"} dot>
            {t(`rooms.reasons.${row.original.reason}`)}
          </StatusChip>
        ),
      },
      {
        accessorKey: "note",
        header: t("rooms.note"),
        cell: ({ row }) => <span className="text-muted-foreground">{row.original.note}</span>,
      },
      ...(canWrite
        ? [
            {
              id: "actions",
              header: "",
              enableSorting: false,
              cell: ({ row }) => (
                <div className="flex justify-end gap-1">
                  <Button size="sm" variant="outline" onClick={() => endNow(row.original)}>
                    <CalendarCheckIcon /> {t("rooms.endNow")}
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
            } satisfies ColumnDef<Row, unknown>,
          ]
        : []),
    ],
    [t, locale, canWrite, endNow],
  );

  const save = async (form: FormData): Promise<string | null> => {
    const body = {
      startDate: text(form, "startDate"),
      endDate: text(form, "endDate"),
      reason: text(form, "reason"),
      note: text(form, "note"),
    };
    const res =
      editing === "new"
        ? await apiSend("POST", `${base}/room-blocks`, { ...body, roomId: text(form, "roomId") })
        : await apiSend("PATCH", `${base}/room-blocks/${editing!.id}`, body);
    if (!res.ok) return res.message;
    router.refresh();
    return null;
  };

  const remove = async () => {
    if (editing === "new" || !editing || !window.confirm(t("forms.confirmDelete"))) return;
    const res = await apiSend("DELETE", `${base}/room-blocks/${editing.id}`);
    if (!res.ok) return window.alert(res.message);
    setEditing(null);
    router.refresh();
  };

  const current = editing === "new" ? null : editing;
  return (
    <div className="flex flex-col gap-4">
      {canWrite && rooms.length > 0 && (
        <div className="flex justify-end">
          <Button onClick={() => setEditing("new")}>
            <PlusIcon /> {t("rooms.addBlock")}
          </Button>
        </div>
      )}
      <Card className="p-4">
        <DataTable
          columns={columns}
          data={rows}
          getRowId={(r) => r.id}
          empty={
            <EmptyState
              icon={<WrenchIcon />}
              title={t("rooms.noBlocks")}
              description={t("rooms.noBlocksHint")}
            />
          }
        />
      </Card>
      <FormDialog
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
        title={current ? `${t("rooms.editBlock")} · ${current.roomNumber}` : t("rooms.addBlock")}
        onSubmit={save}
        extraAction={
          current && (
            <Button type="button" variant="ghost" className="mr-auto text-danger" onClick={remove}>
              {t("forms.delete")}
            </Button>
          )
        }
      >
        {!current && (
          <Field label={t("rooms.number")}>
            <NativeSelect name="roomId" required>
              {rooms
                .filter((r) => r.isActive)
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.number}
                  </option>
                ))}
            </NativeSelect>
          </Field>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("rooms.start")}>
            <Input
              name="startDate"
              type="date"
              required
              defaultValue={current?.startDate ?? today}
            />
          </Field>
          <Field label={t("rooms.end")} hint={t("rooms.endHint")}>
            <Input name="endDate" type="date" defaultValue={current?.endDate ?? ""} />
          </Field>
        </div>
        <Field label={t("rooms.reason")}>
          <NativeSelect name="reason" defaultValue={current?.reason ?? "maintenance"}>
            {BLOCK_REASONS.map((r) => (
              <option key={r} value={r}>
                {t(`rooms.reasons.${r}`)}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label={t("rooms.note")}>
          <Input name="note" defaultValue={current?.note ?? ""} />
        </Field>
      </FormDialog>
    </div>
  );
}
