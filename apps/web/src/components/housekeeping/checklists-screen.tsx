"use client";
import { HK_TASK_TYPES, type HkTaskType } from "@resovia/core/housekeeping";
import { Button, Card, Input, NativeSelect, StatusChip } from "@resovia/ui";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ListChecksIcon,
  PencilIcon,
  PlusIcon,
  TrashIcon,
  XIcon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { useT } from "@/i18n/client";
import { useToast } from "../bookings/toast";
import { apiSend } from "../rooms-rates/client-api";
import { Field, FormDialog, text } from "../rooms-rates/form";
import { hkError } from "./shared";
import type { ChecklistTemplate } from "./types";

export function ChecklistsScreen({
  propertyId,
  templates,
  roomTypes,
  canEdit,
}: {
  propertyId: string;
  templates: ChecklistTemplate[];
  roomTypes: { id: string; name: string }[];
  canEdit: boolean;
}) {
  const t = useT();
  const router = useRouter();
  const toast = useToast();
  const base = `/properties/${propertyId}/housekeeping/checklists`;
  const [editing, setEditing] = React.useState<ChecklistTemplate | null>(null);
  const [adding, setAdding] = React.useState(false);
  const refresh = () => router.refresh();

  const byType = (type: HkTaskType) => templates.filter((x) => x.taskType === type);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">{t("housekeeping.checklists.intro")}</p>
        {canEdit && roomTypes.length > 0 && (
          <Button variant="outline" onClick={() => setAdding(true)}>
            <PlusIcon /> {t("housekeeping.checklists.addOverride")}
          </Button>
        )}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        {HK_TASK_TYPES.map((type) => (
          <Card key={type} className="flex flex-col gap-3 p-5" data-testid={`checklist-${type}`}>
            <div className="flex items-center gap-2">
              <ListChecksIcon className="size-4 text-primary" />
              <h2 className="font-semibold">{t(`housekeeping.type.${type}`)}</h2>
            </div>
            {byType(type).map((tpl) => (
              <div key={tpl.id} className="flex flex-col gap-2 rounded-lg border p-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-medium">{tpl.name}</div>
                    <div className="text-xs text-muted-foreground">
                      {tpl.roomTypeName
                        ? t("housekeeping.checklists.forRoomType", { roomType: tpl.roomTypeName })
                        : t("housekeeping.checklists.allRooms")}
                      {" · "}
                      {t("housekeeping.checklists.items", { n: tpl.items.length })}
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    {!tpl.isActive && (
                      <StatusChip>{t("housekeeping.checklists.inactive")}</StatusChip>
                    )}
                    {canEdit && (
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={t("housekeeping.checklists.edit")}
                        onClick={() => setEditing(tpl)}
                      >
                        <PencilIcon />
                      </Button>
                    )}
                    {canEdit && tpl.roomTypeId && (
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={t("housekeeping.checklists.delete")}
                        onClick={async () => {
                          const res = await apiSend("DELETE", `${base}/${tpl.id}`);
                          if (!res.ok) toast({ tone: "danger", text: hkError(t, res) });
                          refresh();
                        }}
                      >
                        <TrashIcon />
                      </Button>
                    )}
                  </div>
                </div>
                <ol className="list-decimal space-y-0.5 pl-5 text-sm text-muted-foreground">
                  {tpl.items.map((item, i) => (
                    <li key={i}>{item.label}</li>
                  ))}
                </ol>
              </div>
            ))}
          </Card>
        ))}
      </div>

      {editing && (
        <EditDialog
          key={editing.id}
          template={editing}
          onClose={() => setEditing(null)}
          onSave={async (name, items) => {
            const res = await apiSend("PATCH", `${base}/${editing.id}`, {
              name,
              items,
              expectedVersion: editing.version,
            });
            if (!res.ok) return hkError(t, res);
            refresh();
            return null;
          }}
        />
      )}

      <FormDialog
        open={adding}
        onOpenChange={setAdding}
        title={t("housekeeping.checklists.overrideTitle")}
        description={t("housekeeping.checklists.overrideDescription")}
        onSubmit={async (form) => {
          const type = (text(form, "taskType") ?? "checkout") as HkTaskType;
          const main = templates.find((x) => x.taskType === type && x.roomTypeId === null);
          const roomType = roomTypes.find((r) => r.id === text(form, "roomTypeId"));
          const res = await apiSend("POST", base, {
            taskType: type,
            roomTypeId: roomType?.id,
            name: `${roomType?.name ?? ""} · ${t(`housekeeping.type.${type}`)}`,
            items: main?.items ?? [{ label: t("housekeeping.checklists.itemPlaceholder") }],
          });
          if (!res.ok) return hkError(t, res);
          refresh();
          return null;
        }}
      >
        <Field label={t("housekeeping.checklists.taskType")}>
          <NativeSelect name="taskType" defaultValue="checkout">
            {HK_TASK_TYPES.map((type) => (
              <option key={type} value={type}>
                {t(`housekeeping.type.${type}`)}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label={t("housekeeping.checklists.roomType")}>
          <NativeSelect name="roomTypeId" required defaultValue={roomTypes[0]?.id}>
            {roomTypes.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </NativeSelect>
        </Field>
      </FormDialog>
    </div>
  );
}

function EditDialog({
  template,
  onClose,
  onSave,
}: {
  template: ChecklistTemplate;
  onClose: () => void;
  onSave: (name: string, items: { label: string }[]) => Promise<string | null>;
}) {
  const t = useT();
  const [items, setItems] = React.useState(() =>
    template.items.map((item, i) => ({ key: `${i}`, label: item.label })),
  );
  const move = (i: number, by: number) =>
    setItems((prev) => {
      const next = [...prev];
      const [it] = next.splice(i, 1);
      next.splice(i + by, 0, it!);
      return next;
    });
  return (
    <FormDialog
      open
      onOpenChange={(v) => !v && onClose()}
      title={t("housekeeping.checklists.editTitle", { name: template.name })}
      onSubmit={(form) =>
        onSave(
          text(form, "name") ?? template.name,
          items.map((i) => ({ label: i.label.trim() })).filter((i) => i.label !== ""),
        )
      }
    >
      <Field label={t("housekeeping.checklists.name")}>
        <Input name="name" defaultValue={template.name} required maxLength={100} />
      </Field>
      <ol className="flex flex-col gap-2">
        {items.map((item, i) => (
          <li key={item.key} className="flex items-center gap-1">
            <span className="tabular w-6 text-right text-xs text-muted-foreground">{i + 1}.</span>
            <Input
              value={item.label}
              maxLength={200}
              placeholder={t("housekeeping.checklists.itemPlaceholder")}
              aria-label={`${i + 1}`}
              onChange={(e) =>
                setItems((prev) =>
                  prev.map((x) => (x.key === item.key ? { ...x, label: e.target.value } : x)),
                )
              }
            />
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              disabled={i === 0}
              aria-label={t("housekeeping.checklists.moveUp")}
              onClick={() => move(i, -1)}
            >
              <ArrowUpIcon />
            </Button>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              disabled={i === items.length - 1}
              aria-label={t("housekeeping.checklists.moveDown")}
              onClick={() => move(i, 1)}
            >
              <ArrowDownIcon />
            </Button>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              disabled={items.length <= 1}
              aria-label={t("housekeeping.checklists.remove")}
              onClick={() => setItems((prev) => prev.filter((x) => x.key !== item.key))}
            >
              <XIcon />
            </Button>
          </li>
        ))}
      </ol>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="self-start"
        disabled={items.length >= 50}
        onClick={() => setItems((prev) => [...prev, { key: `n${Date.now()}`, label: "" }])}
      >
        <PlusIcon /> {t("housekeeping.checklists.addItem")}
      </Button>
    </FormDialog>
  );
}
