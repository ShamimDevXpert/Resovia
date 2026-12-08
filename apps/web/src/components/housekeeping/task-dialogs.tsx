"use client";
import { HK_TASK_TYPES } from "@resovia/core/housekeeping";
import { Button, Checkbox, NativeSelect, StatusChip, cn } from "@resovia/ui";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@resovia/ui/primitives/dialog";
import * as React from "react";
import { useLocale, useT } from "@/i18n/client";
import { clock } from "../cashbox/format";
import { apiGet, apiSend } from "../rooms-rates/client-api";
import { Field, FormDialog, text } from "../rooms-rates/form";
import { hkError, STATUS_TONE, TextArea } from "./shared";
import type { HkAbilities, HkBoard, HkTask, HkTaskDetail, Person } from "./types";

const useDetail = (base: string, taskId: string | null, open: boolean) => {
  const [detail, setDetail] = React.useState<HkTaskDetail | null>(null);
  const reload = React.useCallback(async () => {
    if (!taskId) return;
    setDetail(await apiGet<HkTaskDetail>(`${base}/housekeeping/tasks/${taskId}`));
  }, [base, taskId]);
  React.useEffect(() => {
    if (open) {
      setDetail(null);
      void reload();
    }
  }, [open, reload]);
  return { detail, reload };
};

/**
 * Task sheet: the checklist to tick while cleaning, then Finish. Supervisors
 * can also reassign or cancel from here.
 */
export function TaskDialog({
  base,
  taskId,
  open,
  onOpenChange,
  onChanged,
  staff,
  abilities,
  timeZone,
}: {
  base: string;
  taskId: string | null;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onChanged: () => void;
  staff: Person[];
  abilities: HkAbilities;
  timeZone: string;
}) {
  const t = useT();
  const locale = useLocale();
  const { detail, reload } = useDetail(base, taskId, open);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, start] = React.useTransition();
  React.useEffect(() => setError(null), [open]);

  const mine = abilities.canInspect || !detail?.assignee || detail.assignee.id === abilities.userId;
  const canTick = abilities.canWrite && detail?.status === "cleaning" && mine;
  const allDone = detail ? detail.items.every((i) => i.done) : false;

  const send = (method: "POST" | "PATCH", path: string, body: unknown, after?: () => void) =>
    start(async () => {
      setError(null);
      const res = await apiSend(method, `${base}/housekeeping/tasks/${taskId}${path}`, body);
      if (!res.ok) {
        setError(hkError(t, res));
        await reload();
        return;
      }
      await reload();
      onChanged();
      after?.();
    });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {detail
              ? t("housekeeping.taskTitle", {
                  number: detail.roomNumber,
                  type: t(`housekeeping.type.${detail.type}`),
                })
              : "…"}
          </DialogTitle>
          {detail && (
            <DialogDescription className="flex flex-wrap items-center gap-2">
              <StatusChip tone={STATUS_TONE[detail.status]} dot>
                {t(`housekeeping.status.${detail.status}`)}
              </StatusChip>
              <span>
                {detail.roomTypeName}
                {detail.floor !== null && ` · ${t("housekeeping.floor", { n: detail.floor })}`}
                {" · "}
                {t(`housekeeping.source.${detail.source}`)}
              </span>
            </DialogDescription>
          )}
        </DialogHeader>
        {detail && (
          <div className="flex flex-col gap-4">
            {detail.inspectionNote && detail.status === "cleaning" && (
              <p className="rounded-md border border-danger/30 bg-danger/8 px-3 py-2 text-sm">
                {t("housekeeping.lastInspection", { note: detail.inspectionNote })}
              </p>
            )}
            {detail.note && <p className="text-sm text-muted-foreground">{detail.note}</p>}
            <ul className="flex flex-col divide-y rounded-lg border" data-testid="checklist">
              {detail.items.map((item) => (
                <li key={item.id} className="flex items-start gap-3 px-3 py-2.5">
                  <Checkbox
                    id={`item-${item.id}`}
                    checked={item.done}
                    disabled={!canTick || pending}
                    onCheckedChange={(v) =>
                      send("PATCH", `/items/${item.id}`, { done: v === true })
                    }
                    className="mt-0.5"
                  />
                  <label
                    htmlFor={`item-${item.id}`}
                    className={cn(
                      "flex-1 text-sm",
                      item.done && "text-muted-foreground line-through",
                    )}
                  >
                    {item.label}
                    {item.doneBy && item.doneAt && (
                      <span className="block text-xs text-muted-foreground no-underline">
                        {t("housekeeping.doneBy", {
                          name: item.doneBy.name,
                          time: clock(item.doneAt, timeZone, locale),
                        })}
                      </span>
                    )}
                  </label>
                </li>
              ))}
            </ul>
            {abilities.canInspect &&
              (detail.status === "pending" ||
                detail.status === "assigned" ||
                detail.status === "cleaning") && (
                <Field label={t("housekeeping.assigneeLabel")}>
                  <NativeSelect
                    value={detail.assignee?.id ?? ""}
                    disabled={pending}
                    onChange={(e) =>
                      send("POST", "/assign", {
                        userId: e.target.value || null,
                        expectedVersion: detail.version,
                      })
                    }
                  >
                    <option value="">{t("housekeeping.nobody")}</option>
                    {staff.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </NativeSelect>
                </Field>
              )}
            {error && (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            )}
          </div>
        )}
        <DialogFooter className="gap-2">
          {detail &&
            abilities.canInspect &&
            ["pending", "assigned", "cleaning", "awaiting_inspection"].includes(detail.status) && (
              <Button
                variant="ghost"
                className="text-danger sm:mr-auto"
                disabled={pending}
                onClick={() =>
                  send("POST", "/cancel", { expectedVersion: detail.version }, () =>
                    onOpenChange(false),
                  )
                }
              >
                {t("housekeeping.cancelTask")}
              </Button>
            )}
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("forms.cancel")}
          </Button>
          {detail &&
            abilities.canWrite &&
            mine &&
            (detail.status === "pending" || detail.status === "assigned") && (
              <Button
                disabled={pending}
                onClick={() => send("POST", "/start", { expectedVersion: detail.version })}
              >
                {t("housekeeping.startCleaning")}
              </Button>
            )}
          {canTick && (
            <Button
              disabled={pending || !allDone}
              onClick={() =>
                send("POST", "/finish", { expectedVersion: detail!.version }, () =>
                  onOpenChange(false),
                )
              }
            >
              {t("housekeeping.finish")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Inspection: pass makes the room Ready; fail needs a note and goes back to cleaning. */
export function InspectDialog({
  base,
  task,
  open,
  onOpenChange,
  onChanged,
}: {
  base: string;
  task: HkTask | null;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onChanged: () => void;
}) {
  const t = useT();
  const { detail } = useDetail(base, task?.id ?? null, open);
  const [redo, setRedo] = React.useState<Set<string>>(new Set());
  const [note, setNote] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [pending, start] = React.useTransition();
  React.useEffect(() => {
    if (open) {
      setRedo(new Set());
      setNote("");
      setError(null);
    }
  }, [open]);

  const submit = (result: "pass" | "fail") =>
    start(async () => {
      if (result === "fail" && !note.trim()) {
        setError(t("housekeeping.inspectNoteHint"));
        return;
      }
      const res = await apiSend("POST", `${base}/housekeeping/tasks/${task!.id}/inspect`, {
        result,
        note: note.trim() || null,
        reopenItemIds: result === "fail" ? [...redo] : undefined,
        expectedVersion: task!.version,
      });
      if (!res.ok) {
        setError(hkError(t, res));
        onChanged();
        return;
      }
      onChanged();
      onOpenChange(false);
    });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {t("housekeeping.inspectTitle", { number: task?.roomNumber ?? "" })}
          </DialogTitle>
          <DialogDescription>{t("housekeeping.inspectDescription")}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          {detail && detail.items.length > 0 && (
            <div className="flex flex-col gap-2">
              <span className="text-sm font-medium">{t("housekeeping.redoLabel")}</span>
              <ul className="flex flex-col divide-y rounded-lg border">
                {detail.items.map((item) => (
                  <li key={item.id} className="flex items-center gap-3 px-3 py-2">
                    <Checkbox
                      id={`redo-${item.id}`}
                      checked={redo.has(item.id)}
                      onCheckedChange={(v) =>
                        setRedo((prev) => {
                          const next = new Set(prev);
                          if (v === true) next.add(item.id);
                          else next.delete(item.id);
                          return next;
                        })
                      }
                    />
                    <label htmlFor={`redo-${item.id}`} className="text-sm">
                      {item.label}
                    </label>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <Field label={t("housekeeping.inspectNote")} hint={t("housekeeping.inspectNoteHint")}>
            <TextArea
              name="note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={500}
            />
          </Field>
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" disabled={pending} onClick={() => submit("fail")}>
            {t("housekeeping.fail")}
          </Button>
          <Button disabled={pending} onClick={() => submit("pass")}>
            {t("housekeeping.pass")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function AddTaskDialog({
  base,
  board,
  abilities,
  open,
  onOpenChange,
  onChanged,
}: {
  base: string;
  board: HkBoard;
  abilities: HkAbilities;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onChanged: () => void;
}) {
  const t = useT();
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("housekeeping.addTitle")}
      description={t("housekeeping.addDescription")}
      submitLabel={t("housekeeping.addTask")}
      onSubmit={async (form) => {
        const roomId = text(form, "roomId");
        if (!roomId) return t("housekeeping.errors.invalid_request");
        const res = await apiSend("POST", `${base}/housekeeping/tasks`, {
          roomId,
          type: text(form, "type"),
          assignedTo: text(form, "assignedTo"),
          note: text(form, "note"),
        });
        if (!res.ok) return hkError(t, res);
        onChanged();
        return null;
      }}
    >
      <Field label={t("housekeeping.roomLabel")}>
        <NativeSelect name="roomId" required defaultValue="">
          <option value="" disabled>
            {t("housekeeping.choose")}
          </option>
          {board.rooms.map((r) => (
            <option key={r.id} value={r.id}>
              {r.number} · {r.roomTypeName}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field label={t("housekeeping.typeLabel")}>
        <NativeSelect name="type" defaultValue="deep_clean">
          {HK_TASK_TYPES.map((type) => (
            <option key={type} value={type}>
              {t(`housekeeping.type.${type}`)}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field label={t("housekeeping.assigneeLabel")}>
        <NativeSelect name="assignedTo" defaultValue="">
          <option value="">{t("housekeeping.nobody")}</option>
          {(abilities.canInspect
            ? board.staff
            : board.staff.filter((p) => p.id === abilities.userId)
          ).map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field label={t("housekeeping.noteLabel")}>
        <TextArea name="note" maxLength={500} />
      </Field>
    </FormDialog>
  );
}
