"use client";
import { MAINTENANCE_CATEGORIES, MAINTENANCE_PRIORITIES } from "@resovia/core/housekeeping";
import { Button, Card, EmptyState, Input, NativeSelect, StatStrip, StatusChip } from "@resovia/ui";
import { BanIcon, CircleDotIcon, PlusIcon, WrenchIcon } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import * as React from "react";
import { useLocale, useT } from "@/i18n/client";
import { useToast } from "../bookings/toast";
import { dateTime } from "../cashbox/format";
import { apiSend } from "../rooms-rates/client-api";
import { Field, FormDialog, checked, text } from "../rooms-rates/form";
import { hkError, LiveDot, PRIORITY_TONE, TextArea, TICKET_TONE, useLiveRefresh } from "./shared";
import type { HkAbilities, Ticket, TicketList } from "./types";

type Closing = { ticket: Ticket; action: "resolve" | "cancel" } | null;

export function MaintenanceScreen({
  propertyId,
  timeZone,
  data,
  rooms,
  abilities,
  filter,
}: {
  propertyId: string;
  timeZone: string;
  data: TicketList;
  rooms: { id: string; number: string; roomTypeName: string }[];
  abilities: HkAbilities;
  filter: "open" | "closed" | "all";
}) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const toast = useToast();
  const base = `/properties/${propertyId}`;
  const connected = useLiveRefresh(propertyId);
  const [creating, setCreating] = React.useState(false);
  const [closing, setClosing] = React.useState<Closing>(null);
  const [busy, startBusy] = React.useTransition();
  const refresh = React.useCallback(() => router.refresh(), [router]);

  const setFilter = (value: string) => {
    const next = new URLSearchParams(params.toString());
    if (value === "open") next.delete("status");
    else next.set("status", value);
    router.replace(`${pathname}?${next.toString()}`);
  };

  const post = (ticket: Ticket, path: string, body: unknown) =>
    startBusy(async () => {
      const res = await apiSend(
        "POST",
        `${base}/housekeeping/maintenance/${ticket.id}/${path}`,
        body,
      );
      if (!res.ok) toast({ tone: "danger", text: hkError(t, res) });
      refresh();
    });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex justify-end">
        <LiveDot connected={connected} t={t} />
      </div>
      <StatStrip
        items={[
          {
            icon: <CircleDotIcon className="size-4" />,
            label: t("housekeeping.maintenance.open"),
            value: data.counts.open,
          },
          {
            icon: <WrenchIcon className="size-4" />,
            label: t("housekeeping.maintenance.inProgress"),
            value: data.counts.inProgress,
          },
          {
            icon: <BanIcon className="size-4" />,
            label: t("housekeeping.maintenance.blocking"),
            value: data.counts.blockingRooms,
          },
        ]}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex rounded-lg border bg-card p-0.5">
          {(["open", "closed", "all"] as const).map((f) => (
            <Button
              key={f}
              size="sm"
              variant={filter === f ? "secondary" : "ghost"}
              aria-pressed={filter === f}
              onClick={() => setFilter(f)}
            >
              {t(
                `housekeeping.maintenance.filter${f === "open" ? "Open" : f === "closed" ? "Closed" : "All"}`,
              )}
            </Button>
          ))}
        </div>
        {abilities.canWrite && (
          <Button onClick={() => setCreating(true)}>
            <PlusIcon /> {t("housekeeping.maintenance.new")}
          </Button>
        )}
      </div>

      {data.tickets.length === 0 ? (
        <EmptyState
          icon={<WrenchIcon />}
          title={t("housekeeping.maintenance.empty")}
          description={t("housekeeping.maintenance.emptyHint")}
        />
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-sm" data-testid="tickets">
            <thead className="border-b text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5 font-medium">
                  {t("housekeeping.maintenance.col.number")}
                </th>
                <th className="px-4 py-2.5 font-medium">
                  {t("housekeeping.maintenance.col.where")}
                </th>
                <th className="px-4 py-2.5 font-medium">
                  {t("housekeeping.maintenance.col.problem")}
                </th>
                <th className="px-4 py-2.5 font-medium">
                  {t("housekeeping.maintenance.col.priority")}
                </th>
                <th className="px-4 py-2.5 font-medium">
                  {t("housekeeping.maintenance.col.status")}
                </th>
                <th className="px-4 py-2.5 font-medium">
                  {t("housekeeping.maintenance.col.assignee")}
                </th>
                <th className="px-4 py-2.5" />
              </tr>
            </thead>
            <tbody className="divide-y">
              {data.tickets.map((ticket) => {
                const live = ticket.status === "open" || ticket.status === "in_progress";
                return (
                  <tr key={ticket.id} data-testid={`ticket-${ticket.number}`}>
                    <td className="tabular px-4 py-3 font-medium whitespace-nowrap">
                      {ticket.number}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-medium">
                        {ticket.room
                          ? t("housekeeping.room", { number: ticket.room.number })
                          : ticket.location}
                      </div>
                      {ticket.blocksRoom && (
                        <StatusChip tone="danger" className="mt-1 text-xs">
                          {t("housekeeping.maintenance.blocksRoom")}
                        </StatusChip>
                      )}
                    </td>
                    <td className="max-w-80 px-4 py-3">
                      <div className="font-medium">{ticket.title}</div>
                      <div className="text-xs text-muted-foreground">
                        {t(`housekeeping.maintenance.categories.${ticket.category}`)}
                        {" · "}
                        {t("housekeeping.maintenance.reported", {
                          name: ticket.reportedBy.name,
                          time: dateTime(ticket.createdAt, timeZone, locale),
                        })}
                      </div>
                      {ticket.resolutionNote && (
                        <div className="mt-1 text-xs text-muted-foreground">
                          {ticket.resolvedBy && ticket.resolvedAt
                            ? `${t("housekeeping.maintenance.resolvedBy", {
                                name: ticket.resolvedBy.name,
                                time: dateTime(ticket.resolvedAt, timeZone, locale),
                              })}: `
                            : ""}
                          {ticket.resolutionNote}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <StatusChip tone={PRIORITY_TONE[ticket.priority]}>
                        {t(`housekeeping.maintenance.priorities.${ticket.priority}`)}
                      </StatusChip>
                    </td>
                    <td className="px-4 py-3">
                      <StatusChip tone={TICKET_TONE[ticket.status]} variant="plain" dot>
                        {t(`housekeeping.maintenance.statuses.${ticket.status}`)}
                      </StatusChip>
                    </td>
                    <td className="px-4 py-3">
                      {live && abilities.canWrite ? (
                        <NativeSelect
                          className="w-auto"
                          value={ticket.assignee?.id ?? ""}
                          disabled={busy}
                          aria-label={t("housekeeping.maintenance.assignee")}
                          onChange={(e) =>
                            post(ticket, "assign", {
                              userId: e.target.value || null,
                              expectedVersion: ticket.version,
                            })
                          }
                        >
                          <option value="">{t("housekeeping.maintenance.unassigned")}</option>
                          {data.staff.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                        </NativeSelect>
                      ) : (
                        (ticket.assignee?.name ?? "—")
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {live && abilities.canWrite && (
                        <div className="flex justify-end gap-2">
                          {ticket.room && !ticket.blocksRoom && (
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={busy}
                              onClick={() => post(ticket, "block", {})}
                            >
                              {t("housekeeping.maintenance.blockNow")}
                            </Button>
                          )}
                          {ticket.status === "open" && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              onClick={() =>
                                post(ticket, "start", { expectedVersion: ticket.version })
                              }
                            >
                              {t("housekeeping.maintenance.start")}
                            </Button>
                          )}
                          <Button
                            size="sm"
                            onClick={() => setClosing({ ticket, action: "resolve" })}
                          >
                            {t("housekeeping.maintenance.resolve")}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-danger"
                            onClick={() => setClosing({ ticket, action: "cancel" })}
                          >
                            {t("housekeeping.maintenance.cancel")}
                          </Button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}

      <FormDialog
        open={creating}
        onOpenChange={setCreating}
        title={t("housekeeping.maintenance.newTitle")}
        description={t("housekeeping.maintenance.newDescription")}
        submitLabel={t("housekeeping.maintenance.new")}
        onSubmit={async (form) => {
          const roomId = text(form, "roomId");
          const res = await apiSend("POST", `${base}/housekeeping/maintenance`, {
            roomId,
            location: roomId ? null : text(form, "location"),
            title: text(form, "title") ?? "",
            description: text(form, "description"),
            category: text(form, "category"),
            priority: text(form, "priority"),
            assignedTo: text(form, "assignedTo"),
            blockRoom: roomId ? checked(form, "blockRoom") : false,
          });
          if (!res.ok) return hkError(t, res);
          refresh();
          return null;
        }}
      >
        <NewTicketFields rooms={rooms} staff={data.staff} />
      </FormDialog>

      <FormDialog
        open={closing !== null}
        onOpenChange={(v) => !v && setClosing(null)}
        title={
          closing
            ? t(
                closing.action === "resolve"
                  ? "housekeeping.maintenance.resolveTitle"
                  : "housekeeping.maintenance.cancelTitle",
                { number: closing.ticket.number },
              )
            : ""
        }
        description={
          closing?.action === "resolve" && closing.ticket.blocksRoom
            ? t("housekeeping.maintenance.resolveHint")
            : undefined
        }
        submitLabel={
          closing?.action === "resolve"
            ? t("housekeeping.maintenance.resolve")
            : t("housekeeping.maintenance.cancel")
        }
        onSubmit={async (form) => {
          if (!closing) return null;
          const res = await apiSend(
            "POST",
            `${base}/housekeeping/maintenance/${closing.ticket.id}/${closing.action}`,
            { note: text(form, "note"), expectedVersion: closing.ticket.version },
          );
          if (!res.ok) return hkError(t, res);
          refresh();
          return null;
        }}
      >
        <Field
          label={
            closing?.action === "resolve"
              ? t("housekeeping.maintenance.resolveNote")
              : t("housekeeping.maintenance.cancelNote")
          }
        >
          <TextArea name="note" required={closing?.action === "resolve"} maxLength={1000} />
        </Field>
      </FormDialog>
    </div>
  );
}

function NewTicketFields({
  rooms,
  staff,
}: {
  rooms: { id: string; number: string; roomTypeName: string }[];
  staff: { id: string; name: string }[];
}) {
  const t = useT();
  const [roomId, setRoomId] = React.useState("");
  return (
    <>
      <Field label={t("housekeeping.maintenance.where")}>
        <NativeSelect name="roomId" value={roomId} onChange={(e) => setRoomId(e.target.value)}>
          <option value="">{t("housekeeping.maintenance.noRoom")}</option>
          {rooms.map((r) => (
            <option key={r.id} value={r.id}>
              {r.number} · {r.roomTypeName}
            </option>
          ))}
        </NativeSelect>
      </Field>
      {!roomId && (
        <Field
          label={t("housekeeping.maintenance.location")}
          hint={t("housekeeping.maintenance.locationHint")}
        >
          <Input name="location" required maxLength={100} />
        </Field>
      )}
      <Field label={t("housekeeping.maintenance.title")}>
        <Input name="title" required maxLength={200} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("housekeeping.maintenance.category")}>
          <NativeSelect name="category" defaultValue="other">
            {MAINTENANCE_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {t(`housekeeping.maintenance.categories.${c}`)}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label={t("housekeeping.maintenance.priority")}>
          <NativeSelect name="priority" defaultValue="normal">
            {MAINTENANCE_PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {t(`housekeeping.maintenance.priorities.${p}`)}
              </option>
            ))}
          </NativeSelect>
        </Field>
      </div>
      <Field label={t("housekeeping.maintenance.assignee")}>
        <NativeSelect name="assignedTo" defaultValue="">
          <option value="">{t("housekeeping.maintenance.unassigned")}</option>
          {staff.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field label={t("housekeeping.maintenance.description")}>
        <TextArea name="description" maxLength={2000} />
      </Field>
      {roomId && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="blockRoom" className="size-4 accent-primary" />
          {t("housekeeping.maintenance.blockRoom")}
        </label>
      )}
    </>
  );
}
