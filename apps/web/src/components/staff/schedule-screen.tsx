"use client";
import { addDays } from "@resovia/core/rates";
import { Button, Card, cn, EmptyState, Input, NativeSelect, StatusChip } from "@resovia/ui";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@resovia/ui/primitives/dropdown-menu";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  CopyIcon,
  PencilIcon,
  PlusIcon,
  UsersIcon,
} from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import * as React from "react";
import type { MessageKey } from "@/i18n";
import { useLocale, useT } from "@/i18n/client";
import { businessDay } from "../cashbox/format";
import { Field, FormDialog, int, text } from "../rooms-rates/form";
import { useStaffSend } from "./shared";
import type { Shift, StaffAbilities, WeekSchedule } from "./types";

const COLOR: Record<string, string> = {
  info: "bg-info/12 text-info",
  success: "bg-success/12 text-success",
  warning: "bg-warning/15 text-warning",
  accent: "bg-accent/25 text-accent-foreground dark:text-accent",
  neutral: "bg-neutral/15 text-foreground",
  danger: "bg-danger/12 text-danger",
};

const dow = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

export function ScheduleScreen({
  propertyId,
  week,
  abilities,
}: {
  propertyId: string;
  week: WeekSchedule;
  abilities: StaffAbilities;
}) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const { send, pending } = useStaffSend(propertyId);
  const [editShift, setEditShift] = React.useState<Shift | "new" | null>(null);
  const shiftById = new Map(week.shifts.map((s) => [s.id, s]));
  const go = (date: string | null) =>
    router.replace(date ? `${pathname}?week=${date}` : pathname, { scroll: false });
  const setCell = (staffId: string, date: string, value: unknown) =>
    void send("PUT", "/schedule", { entries: [{ staffId, date, value }] });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          size="icon"
          aria-label={t("staff.sched.prev")}
          onClick={() => go(addDays(week.weekStart, -7))}
        >
          <ChevronLeftIcon />
        </Button>
        <span className="min-w-48 text-center font-medium">
          {t("staff.sched.week", { date: businessDay(week.weekStart, locale) })}
        </span>
        <Button
          variant="outline"
          size="icon"
          aria-label={t("staff.sched.next")}
          onClick={() => go(addDays(week.weekStart, 7))}
        >
          <ChevronRightIcon />
        </Button>
        <Button variant="ghost" onClick={() => go(null)}>
          {t("staff.sched.thisWeek")}
        </Button>
        {abilities.canWrite && (
          <Button
            variant="outline"
            className="ms-auto"
            disabled={pending}
            onClick={() =>
              void send<{ copied: number }>(
                "POST",
                "/schedule/copy",
                { week: week.weekStart },
                { success: (d) => t("staff.sched.copied", { n: d.copied }) },
              )
            }
          >
            <CopyIcon /> {t("staff.sched.copy")}
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">{t("staff.sched.hint")}</p>

      {week.rows.length === 0 ? (
        <EmptyState icon={<UsersIcon />} title={t("staff.sched.empty")} />
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-sm" data-testid="schedule-grid">
            <thead className="border-b bg-muted/50 text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2.5 text-left font-medium">{t("staff.att.employee")}</th>
                {week.dates.map((d) => (
                  <th
                    key={d}
                    className={cn(
                      "min-w-24 px-1 py-2.5 text-center font-medium",
                      d === week.today && "text-primary",
                    )}
                  >
                    <div>{t(`staff.days.${dow(d)}` as MessageKey)}</div>
                    <div className="tabular">{Number(d.slice(8))}</div>
                  </th>
                ))}
                <th className="px-3 py-2.5 text-right font-medium">Σ</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {week.rows.map((row) => (
                <tr key={row.staff.id}>
                  <td className="px-3 py-2">
                    <div className="font-medium whitespace-nowrap">{row.staff.name}</div>
                    <div className="text-xs text-muted-foreground">
                      {row.staff.employeeCode}
                      {row.staff.department ? ` · ${row.staff.department}` : ""}
                    </div>
                  </td>
                  {row.cells.map((cell, i) => {
                    const date = week.dates[i]!;
                    if (!cell) return <td key={date} className="bg-muted/30" />;
                    const shift = cell.shiftId ? shiftById.get(cell.shiftId) : undefined;
                    const label = cell.leave
                      ? t("staff.sched.leave")
                      : cell.off
                        ? t("staff.sched.off")
                        : (shift?.name ?? "—");
                    const chip = (
                      <span
                        className={cn(
                          "inline-flex w-full flex-col items-center rounded-md px-1.5 py-1 text-xs font-medium",
                          cell.leave
                            ? "bg-info/12 text-info"
                            : cell.off
                              ? "bg-muted text-muted-foreground"
                              : shift
                                ? COLOR[shift.color]
                                : "text-muted-foreground",
                          !cell.explicit && "opacity-70",
                        )}
                      >
                        {label}
                        {shift && !cell.off && !cell.leave && (
                          <span className="tabular text-[10px] font-normal opacity-80">
                            {shift.startTime}–{shift.endTime}
                          </span>
                        )}
                      </span>
                    );
                    const editable = abilities.canWrite && date >= week.today;
                    return (
                      <td key={date} className="px-1 py-1.5 text-center">
                        {editable ? (
                          <DropdownMenu>
                            <DropdownMenuTrigger
                              className="w-full rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                              data-testid="schedule-cell"
                            >
                              {chip}
                            </DropdownMenuTrigger>
                            <DropdownMenuContent>
                              {week.shifts
                                .filter((s) => s.isActive)
                                .map((s) => (
                                  <DropdownMenuItem
                                    key={s.id}
                                    onSelect={() =>
                                      setCell(row.staff.id, date, { kind: "shift", shiftId: s.id })
                                    }
                                  >
                                    {s.name} ({s.startTime}–{s.endTime})
                                  </DropdownMenuItem>
                                ))}
                              <DropdownMenuItem
                                onSelect={() => setCell(row.staff.id, date, { kind: "off" })}
                              >
                                {t("staff.sched.off")}
                              </DropdownMenuItem>
                              {cell.explicit && (
                                <>
                                  <DropdownMenuSeparator />
                                  <DropdownMenuItem
                                    onSelect={() =>
                                      setCell(row.staff.id, date, { kind: "default" })
                                    }
                                  >
                                    {t("staff.sched.default")}
                                  </DropdownMenuItem>
                                </>
                              )}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        ) : (
                          chip
                        )}
                      </td>
                    );
                  })}
                  <td className="tabular px-3 py-2 text-right text-muted-foreground">
                    {t("staff.sched.hours", { h: Math.round(row.minutes / 60) })}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t bg-muted/30 text-xs text-muted-foreground">
              <tr>
                <td className="px-3 py-2 font-medium">{t("staff.sched.coverage")}</td>
                {week.dates.map((d) => (
                  <td key={d} className="px-1 py-2 text-center">
                    {week.shifts
                      .filter((s) => week.coverage[d]?.[s.id])
                      .map((s) => (
                        <div key={s.id} className="whitespace-nowrap">
                          {s.name} {week.coverage[d]![s.id]}
                        </div>
                      ))}
                  </td>
                ))}
                <td />
              </tr>
            </tfoot>
          </table>
        </Card>
      )}

      <Card className="p-5">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-semibold">{t("staff.sched.shifts")}</h2>
          {abilities.canWrite && (
            <Button variant="outline" size="sm" onClick={() => setEditShift("new")}>
              <PlusIcon /> {t("staff.sched.addShift")}
            </Button>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {week.shifts.map((s) => (
            <div
              key={s.id}
              className={cn(
                "flex items-center gap-2 rounded-lg border px-3 py-2 text-sm",
                !s.isActive && "opacity-60",
              )}
            >
              <span className={cn("size-2.5 rounded-full", COLOR[s.color]?.split(" ")[0])} />
              <span className="font-medium">{s.name}</span>
              <span className="tabular text-muted-foreground">
                {s.startTime}–{s.endTime} · +{s.graceMinutes}m
              </span>
              {!s.isActive && <StatusChip tone="neutral">{t("staff.sched.retired")}</StatusChip>}
              {abilities.canWrite && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-7"
                  aria-label={t("staff.sched.editShift")}
                  onClick={() => setEditShift(s)}
                >
                  <PencilIcon />
                </Button>
              )}
            </div>
          ))}
        </div>
      </Card>

      {editShift && (
        <FormDialog
          open
          onOpenChange={(v) => !v && setEditShift(null)}
          title={editShift === "new" ? t("staff.sched.addShift") : t("staff.sched.editShift")}
          onSubmit={async (f) => {
            const body = {
              name: text(f, "name") ?? "",
              startTime: text(f, "startTime") ?? "",
              endTime: text(f, "endTime") ?? "",
              graceMinutes: int(f, "graceMinutes") ?? 10,
              color: text(f, "color") ?? "info",
              ...(editShift !== "new" && {
                isActive: text(f, "isActive") === "true",
                expectedVersion: editShift.version,
              }),
            };
            const res =
              editShift === "new"
                ? await send("POST", "/shifts", body, { quiet: true })
                : await send("PATCH", `/shifts/${editShift.id}`, body, { quiet: true });
            return res.ok ? null : res.message;
          }}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("staff.sched.name")} className="sm:col-span-2">
              <Input
                name="name"
                required
                maxLength={60}
                defaultValue={editShift === "new" ? "" : editShift.name}
              />
            </Field>
            <Field label={t("staff.sched.start")}>
              <Input
                type="time"
                name="startTime"
                required
                defaultValue={editShift === "new" ? "08:00" : editShift.startTime}
              />
            </Field>
            <Field label={t("staff.sched.end")}>
              <Input
                type="time"
                name="endTime"
                required
                defaultValue={editShift === "new" ? "16:00" : editShift.endTime}
              />
            </Field>
            <Field label={t("staff.sched.grace")}>
              <Input
                type="number"
                name="graceMinutes"
                min={0}
                max={180}
                defaultValue={editShift === "new" ? 10 : editShift.graceMinutes}
              />
            </Field>
            <Field label={t("staff.sched.colour")}>
              <NativeSelect
                name="color"
                defaultValue={editShift === "new" ? "info" : editShift.color}
              >
                {Object.keys(COLOR).map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            {editShift !== "new" && (
              <Field label={t("staff.people.status")}>
                <NativeSelect name="isActive" defaultValue={String(editShift.isActive)}>
                  <option value="true">{t("staff.status.active")}</option>
                  <option value="false">{t("staff.sched.retired")}</option>
                </NativeSelect>
              </Field>
            )}
          </div>
        </FormDialog>
      )}
    </div>
  );
}
