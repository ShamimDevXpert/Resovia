"use client";
import { ATTENDANCE_STATUSES, type AttendanceStatus } from "@resovia/core/staff";
import {
  Button,
  Card,
  Checkbox,
  cn,
  EmptyState,
  Input,
  NativeSelect,
  StatStrip,
  StatusChip,
} from "@resovia/ui";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@resovia/ui/primitives/dropdown-menu";
import {
  CalendarDaysIcon,
  CalendarIcon,
  CheckCircle2Icon,
  ChevronLeftIcon,
  ChevronRightIcon,
  MinusCircleIcon,
  MoreHorizontalIcon,
  PlusIcon,
  SearchIcon,
  SquareArrowOutUpRightIcon,
  UserIcon,
  UsersIcon,
  XCircleIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import * as React from "react";
import type { MessageKey } from "@/i18n";
import { useLocale, useT } from "@/i18n/client";
import { businessDay, dateTime } from "../cashbox/format";
import { Field, FormDialog, text } from "../rooms-rates/form";
import {
  monthLabel,
  PersonCell,
  RemarkChips,
  shiftMonth,
  StateChip,

  TextArea,
  useStaffSend,
} from "./shared";
import type { AttendanceDay, AttendanceRow, Correction, History, StaffAbilities } from "./types";

type View = "daily" | "corrections" | "history";

/** Search, date picker, time zone chip and the Daily · Corrections · History card. */
export function AttendanceScreen({
  propertyId,
  view,
  day,
  corrections,
  correctionStatus,
  history,
  abilities,
}: {
  propertyId: string;
  view: View;
  day: AttendanceDay;
  corrections?: Correction[];
  correctionStatus?: string;
  history?: History;
  abilities: StaffAbilities;
}) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [q, setQ] = React.useState(params.get("q") ?? "");
  const setParam = (updates: Record<string, string | null>) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(updates)) {
      if (v === null || v === "") next.delete(k);
      else next.set(k, v);
    }
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };
  const viewHref = (v: View) => {
    const next = new URLSearchParams(params.toString());
    next.delete("status");
    if (v === "daily") next.delete("view");
    else next.set("view", v);
    return `${pathname}?${next.toString()}`;
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-60 flex-1 sm:max-w-md">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t("staff.search")}
            aria-label={t("staff.search")}
            className="pl-9"
          />
        </div>
        <div className="ms-auto flex items-center gap-2">
          {view !== "history" && (
            <label className="relative flex items-center">
              <CalendarIcon className="pointer-events-none absolute left-3 size-4 text-muted-foreground" />
              <Input
                type="date"
                aria-label={t("staff.att.attendance")}
                value={day.date}
                max={day.today}
                onChange={(e) =>
                  setParam({ date: e.target.value === day.today ? null : e.target.value })
                }
                className="w-44 pl-9"
                data-testid="attendance-date"
              />
            </label>
          )}
          {view !== "history" && day.date !== day.today && (
            <Button variant="outline" onClick={() => setParam({ date: null })}>
              {t("staff.att.today")}
            </Button>
          )}
          <StatusChip tone="neutral" className="rounded-md" data-testid="tz-chip">
            {day.timeZone}
          </StatusChip>
        </div>
      </div>

      <Card className="flex flex-col gap-4 p-4 sm:p-5">
        <div>
          <StatusChip tone="primary" className="rounded-md">
            {t("staff.att.manual")}
          </StatusChip>
        </div>
        <nav className="-mb-px flex gap-1 border-b" aria-label={t("staff.att.attendance")}>
          {(["daily", "corrections", "history"] as const).map((v) => (
            <Link
              key={v}
              href={viewHref(v)}
              aria-current={view === v ? "page" : undefined}
              className={cn(
                "border-b-2 px-3 pt-1 pb-2.5 text-sm font-medium",
                view === v
                  ? "border-primary text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {t(`staff.att.${v}`)}
              {v === "corrections" && day.pendingCorrections > 0 && ` (${day.pendingCorrections})`}
            </Link>
          ))}
        </nav>
        {view === "daily" && (
          <Daily propertyId={propertyId} day={day} q={q} abilities={abilities} />
        )}
        {view === "corrections" && corrections && (
          <Corrections
            propertyId={propertyId}
            items={corrections}
            status={correctionStatus ?? "pending"}
            q={q}
            abilities={abilities}
            onStatus={(s) => setParam({ status: s === "pending" ? null : s })}
          />
        )}
        {view === "history" && history && (
          <HistoryGrid
            history={history}
            q={q}
            locale={locale}
            onMonth={(m) => setParam({ month: m })}
          />
        )}
      </Card>
    </div>
  );
}

const matches = (
  q: string,
  s: { name: string; employeeCode: string; department: string | null },
) => {
  const needle = q.trim().toLowerCase();
  return (
    !needle ||
    s.name.toLowerCase().includes(needle) ||
    s.employeeCode.toLowerCase().includes(needle) ||
    (s.department?.toLowerCase().includes(needle) ?? false)
  );
};

/* ---------- Daily ---------- */

function Daily({
  propertyId,
  day,
  q,
  abilities,
}: {
  propertyId: string;
  day: AttendanceDay;
  q: string;
  abilities: StaffAbilities;
}) {
  const t = useT();
  const locale = useLocale();
  const { send, pending } = useStaffSend(propertyId);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [open, setOpen] = React.useState<{ row: AttendanceRow; mode: "mark" | "correct" } | null>(
    null,
  );
  React.useEffect(() => setSelected(new Set()), [day.date]);
  const rows = day.rows.filter((r) => matches(q, r.staff));
  const notMarked = day.rows.filter((r) => r.state === "not_marked");
  const s = day.summary;
  const allChecked = rows.length > 0 && rows.every((r) => selected.has(r.staff.id));
  const date = businessDay(day.date, locale);

  const markResult = (data: { marked: unknown[]; skipped: unknown[] }) =>
    [
      t("staff.att.marked", { n: data.marked.length }),
      data.skipped.length ? t("staff.att.skipped", { n: data.skipped.length }) : "",
    ]
      .filter(Boolean)
      .join(" ");

  const markSelected = async (status: AttendanceStatus) => {
    const res = await send<{ marked: unknown[]; skipped: unknown[] }>(
      "POST",
      "/attendance/mark",
      { date: day.date, entries: [...selected].map((staffId) => ({ staffId, status })) },
      { success: markResult },
    );
    if (res.ok) setSelected(new Set());
  };

  return (
    <div className="flex flex-col gap-4">
      <StatStrip
        items={[
          { icon: <UserIcon />, label: t("staff.summary.active", { n: s.active }), value: "" },
          {
            icon: <CheckCircle2Icon className="text-success" />,
            label: t("staff.summary.present", { n: s.present }),
            value: "",
          },
          {
            icon: <CalendarDaysIcon className="text-info" />,
            label: t("staff.summary.leave", { n: s.leave }),
            value: "",
          },
          {
            icon: <XCircleIcon className="text-danger" />,
            label: t("staff.summary.absent", { n: s.absent }),
            value: "",
          },
          {
            icon: <MinusCircleIcon />,
            label: t("staff.summary.notMarked", { n: s.notMarked }),
            value: "",
          },
        ]}
      />
      {s.off > 0 && (
        <p className="-mt-2 text-xs text-muted-foreground">
          {t("staff.summary.off", { n: s.off })}
        </p>
      )}
      {!abilities.canWrite && (
        <p className="text-sm text-muted-foreground">{t("staff.att.readOnly")}</p>
      )}

      {abilities.canWrite && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3 text-sm">
            <Checkbox
              checked={allChecked}
              aria-label={t("staff.att.selectAll")}
              onCheckedChange={(v) =>
                setSelected(v ? new Set(rows.map((r) => r.staff.id)) : new Set())
              }
            />
            <span className="text-muted-foreground">
              {t("staff.att.selected", { n: selected.size })}
            </span>
            <DropdownMenu>
              <DropdownMenuTrigger asChild disabled={selected.size === 0 || pending}>
                <Button variant="ghost" size="sm">
                  {t("staff.att.markSelected")}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuLabel>{t("staff.att.markAs")}</DropdownMenuLabel>
                {ATTENDANCE_STATUSES.map((st) => (
                  <DropdownMenuItem key={st} onSelect={() => void markSelected(st)}>
                    {t(`staff.state.${st}` as MessageKey)}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <Button
            variant="link"
            className="text-primary"
            disabled={notMarked.length === 0 || pending || day.date > day.today}
            data-testid="mark-all"
            onClick={() => {
              if (window.confirm(t("staff.att.markAllConfirm", { n: notMarked.length, date }))) {
                void send(
                  "POST",
                  "/attendance/mark-all",
                  { date: day.date },
                  { success: markResult },
                );
              }
            }}
          >
            {t("staff.att.markAll", { n: notMarked.length })}
          </Button>
        </div>
      )}

      {day.rows.length === 0 ? (
        <EmptyState
          icon={<UsersIcon />}
          title={t("staff.att.noPeople")}
          description={t("staff.att.noPeopleHint")}
        />
      ) : rows.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">{t("staff.att.noMatch")}</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full text-sm" data-testid="attendance-table">
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
              <tr>
                {abilities.canWrite && <th className="w-10 px-3 py-2.5" />}
                <th className="px-3 py-2.5 font-medium">{t("staff.att.employee")}</th>
                <th className="px-3 py-2.5 font-medium">{t("staff.att.attendance")}</th>
                <th className="px-3 py-2.5 font-medium">{t("staff.att.checkIn")}</th>
                <th className="px-3 py-2.5 font-medium">{t("staff.att.checkOut")}</th>
                <th className="px-3 py-2.5 font-medium">{t("staff.att.remark")}</th>
                <th className="px-3 py-2.5 text-right font-medium">{t("staff.att.actions")}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((row) => (
                <tr key={row.staff.id} data-testid="attendance-row">
                  {abilities.canWrite && (
                    <td className="px-3 py-2.5">
                      <Checkbox
                        checked={selected.has(row.staff.id)}
                        aria-label={t("staff.att.selectRow", { name: row.staff.name })}
                        onCheckedChange={(v) =>
                          setSelected((prev) => {
                            const next = new Set(prev);
                            if (v) next.add(row.staff.id);
                            else next.delete(row.staff.id);
                            return next;
                          })
                        }
                      />
                    </td>
                  )}
                  <td className="px-3 py-2.5">
                    <PersonCell
                      name={row.staff.name}
                      code={row.staff.employeeCode}
                      sub={row.shift?.name}
                    />
                  </td>
                  <td className="px-3 py-2.5">
                    <StateChip state={row.state} approvedLeave={row.leaveType !== null} />
                  </td>
                  <td className="tabular px-3 py-2.5">{row.checkIn ?? "—"}</td>
                  <td className="tabular px-3 py-2.5">{row.checkOut ?? "—"}</td>
                  <td className="px-3 py-2.5">
                    <RemarkChips remarks={row.remarks} />
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="flex items-center justify-end gap-2">
                      {abilities.canWrite &&
                        row.state === "not_marked" &&
                        day.date <= day.today && (
                          <Button
                            variant="outline"
                            size="sm"
                            className="border-primary/40 text-primary"
                            onClick={() => setOpen({ row, mode: "mark" })}
                          >
                            <PlusIcon /> {t("staff.att.mark")}
                          </Button>
                        )}
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          setOpen({ row, mode: row.edit === "correction" ? "correct" : "mark" })
                        }
                      >
                        <SquareArrowOutUpRightIcon /> {t("staff.att.open")}
                      </Button>
                      {abilities.canWrite && (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="outline" size="icon" className="size-8" aria-label="…">
                              <MoreHorizontalIcon />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            {row.edit === "direct" && day.date <= day.today && (
                              <>
                                <DropdownMenuLabel>{t("staff.att.markAs")}</DropdownMenuLabel>
                                {ATTENDANCE_STATUSES.map((st) => (
                                  <DropdownMenuItem
                                    key={st}
                                    onSelect={() =>
                                      void send(
                                        "POST",
                                        "/attendance/mark",
                                        {
                                          date: day.date,
                                          entries: [{ staffId: row.staff.id, status: st }],
                                        },
                                        { success: markResult },
                                      )
                                    }
                                  >
                                    {t(`staff.state.${st}` as MessageKey)}
                                  </DropdownMenuItem>
                                ))}
                              </>
                            )}
                            <DropdownMenuItem onSelect={() => setOpen({ row, mode: "correct" })}>
                              {t("staff.att.requestCorrection")}
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open && (
        <MarkDialog
          propertyId={propertyId}
          day={day}
          row={open.row}
          mode={open.mode}
          canWrite={abilities.canWrite}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}

function MarkDialog({
  propertyId,
  day,
  row,
  mode,
  canWrite,
  onClose,
}: {
  propertyId: string;
  day: AttendanceDay;
  row: AttendanceRow;
  mode: "mark" | "correct";
  canWrite: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const locale = useLocale();
  const { send } = useStaffSend(propertyId);
  const initial: AttendanceStatus =
    row.state === "not_marked" ? "present" : (row.state as AttendanceStatus);
  const [status, setStatus] = React.useState<AttendanceStatus>(initial);
  const times = status === "present" || status === "half_day";
  const correcting = mode === "correct";
  return (
    <FormDialog
      open
      onOpenChange={(v) => !v && onClose()}
      title={
        correcting
          ? t("staff.att.correctionTitle", {
              name: row.staff.name,
              date: businessDay(day.date, locale),
            })
          : t("staff.att.markTitle", { name: row.staff.name })
      }
      description={
        correcting
          ? t("staff.att.correctionHint")
          : t("staff.att.markDescription", {
              date: businessDay(day.date, locale),
              tz: day.timeZone,
            })
      }
      submitLabel={correcting ? t("staff.att.requestCorrection") : undefined}
      onSubmit={async (f) => {
        if (!canWrite) return null;
        const checkIn = times ? text(f, "checkIn") : null;
        const checkOut = times ? text(f, "checkOut") : null;
        const res = correcting
          ? await send(
              "POST",
              "/attendance/corrections",
              {
                staffId: row.staff.id,
                date: day.date,
                status,
                checkIn,
                checkOut,
                reason: text(f, "reason") ?? "",
              },
              { success: t("staff.att.requested"), quiet: true },
            )
          : await send(
              "POST",
              "/attendance/mark",
              {
                date: day.date,
                entries: [
                  { staffId: row.staff.id, status, checkIn, checkOut, note: text(f, "note") },
                ],
                expectedVersion: row.record?.version,
              },
              { success: t("staff.att.marked", { n: 1 }), quiet: true },
            );
        return res.ok ? null : res.message;
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("staff.att.status")} className="sm:col-span-2">
          <NativeSelect
            name="status"
            value={status}
            disabled={!canWrite}
            onChange={(e) => setStatus(e.target.value as AttendanceStatus)}
          >
            {ATTENDANCE_STATUSES.map((st) => (
              <option key={st} value={st}>
                {t(`staff.state.${st}` as MessageKey)}
              </option>
            ))}
          </NativeSelect>
        </Field>
        {times && (
          <>
            <Field label={t("staff.att.checkIn")}>
              <Input
                type="time"
                name="checkIn"
                defaultValue={row.checkIn ?? row.shift?.startTime ?? ""}
                disabled={!canWrite}
              />
            </Field>
            <Field label={t("staff.att.checkOut")}>
              <Input
                type="time"
                name="checkOut"
                defaultValue={row.checkOut ?? ""}
                disabled={!canWrite}
              />
            </Field>
          </>
        )}
        {row.shift && (
          <p className="text-xs text-muted-foreground sm:col-span-2">
            {t("staff.att.shift")}: {row.shift.name} ({row.shift.startTime}–{row.shift.endTime})
          </p>
        )}
        {correcting ? (
          <Field label={t("staff.att.reason")} className="sm:col-span-2">
            <TextArea name="reason" required maxLength={500} />
          </Field>
        ) : (
          <Field label={t("staff.att.note")} className="sm:col-span-2">
            <TextArea
              name="note"
              maxLength={300}
              defaultValue={row.note ?? ""}
              disabled={!canWrite}
            />
          </Field>
        )}
      </div>
    </FormDialog>
  );
}

/* ---------- Corrections ---------- */

const CORRECTION_TONE = { pending: "accent", approved: "success", rejected: "neutral" } as const;

function Corrections({
  propertyId,
  items,
  status,
  q,
  abilities,
  onStatus,
}: {
  propertyId: string;
  items: Correction[];
  status: string;
  q: string;
  abilities: StaffAbilities;
  onStatus: (s: string) => void;
}) {
  const t = useT();
  const locale = useLocale();
  const { send, pending } = useStaffSend(propertyId);
  const shown = items.filter((c) => matches(q, c.staff));
  const describe = (
    v: { status: AttendanceStatus; checkIn: string | null; checkOut: string | null } | null,
  ) =>
    v
      ? `${t(`staff.state.${v.status}` as MessageKey)}${v.checkIn ? ` ${v.checkIn}` : ""}${v.checkOut ? `–${v.checkOut}` : ""}`
      : t("staff.corr.notMarked");
  return (
    <div className="flex flex-col gap-3">
      <div className="flex gap-2">
        {(["pending", "approved", "rejected", "all"] as const).map((s) => (
          <Button
            key={s}
            size="sm"
            variant={status === s ? "secondary" : "ghost"}
            onClick={() => onStatus(s)}
          >
            {t(`staff.corr.${s}`)}
          </Button>
        ))}
      </div>
      {shown.length === 0 ? (
        <EmptyState icon={<CheckCircle2Icon />} title={t("staff.corr.empty")} />
      ) : (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full text-sm" data-testid="corrections-table">
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2.5 font-medium">{t("staff.att.employee")}</th>
                <th className="px-3 py-2.5 font-medium">{t("staff.corr.date")}</th>
                <th className="px-3 py-2.5 font-medium">{t("staff.corr.from")}</th>
                <th className="px-3 py-2.5 font-medium">{t("staff.corr.to")}</th>
                <th className="px-3 py-2.5 font-medium">{t("staff.att.reason")}</th>
                <th className="px-3 py-2.5 font-medium">{t("staff.corr.by")}</th>
                <th className="px-3 py-2.5 text-right font-medium">{t("staff.att.actions")}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {shown.map((c) => (
                <tr key={c.id}>
                  <td className="px-3 py-2.5">
                    <PersonCell name={c.staff.name} code={c.staff.employeeCode} />
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap">{businessDay(c.date, locale)}</td>
                  <td className="px-3 py-2.5 text-muted-foreground">{describe(c.before)}</td>
                  <td className="px-3 py-2.5 font-medium">{describe(c.requested)}</td>
                  <td className="max-w-64 px-3 py-2.5">{c.reason}</td>
                  <td className="px-3 py-2.5 text-muted-foreground">
                    {c.requestedBy.name}
                    <div className="text-xs">{dateTime(c.requestedAt, "Asia/Dhaka", locale)}</div>
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    {c.status === "pending" && abilities.canApprove ? (
                      <div className="flex justify-end gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={pending}
                          onClick={() =>
                            void send(
                              "POST",
                              `/attendance/corrections/${c.id}/decide`,
                              { approve: false },
                              { success: t("staff.corr.done") },
                            )
                          }
                        >
                          {t("staff.corr.reject")}
                        </Button>
                        <Button
                          size="sm"
                          disabled={pending}
                          onClick={() =>
                            void send(
                              "POST",
                              `/attendance/corrections/${c.id}/decide`,
                              { approve: true },
                              { success: t("staff.corr.done") },
                            )
                          }
                        >
                          {t("staff.corr.approve")}
                        </Button>
                      </div>
                    ) : (
                      <div className="flex flex-col items-end gap-1">
                        <StatusChip tone={CORRECTION_TONE[c.status]}>
                          {t(`staff.corr.${c.status}`)}
                        </StatusChip>
                        {c.decidedBy && (
                          <span className="text-xs text-muted-foreground">{c.decidedBy.name}</span>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/* ---------- History ---------- */

const CELL: Record<string, string> = {
  present: "bg-success/12 text-success",
  half_day: "bg-warning/15 text-warning",
  absent: "bg-danger/12 text-danger",
  leave: "bg-info/12 text-info",
  off: "bg-muted text-muted-foreground",
  not_marked: "text-muted-foreground",
};

function HistoryGrid({
  history,
  q,
  locale,
  onMonth,
}: {
  history: History;
  q: string;
  locale: "en" | "bn";
  onMonth: (m: string) => void;
}) {
  const t = useT();
  const rows = history.rows.filter((r) => matches(q, r.staff));
  const thisMonth = history.today.slice(0, 7);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <Button
            variant="outline"
            size="icon"
            aria-label={t("staff.hist.prev")}
            onClick={() => onMonth(shiftMonth(history.month, -1))}
          >
            <ChevronLeftIcon />
          </Button>
          <span className="min-w-40 text-center font-medium">
            {monthLabel(history.month, locale)}
          </span>
          <Button
            variant="outline"
            size="icon"
            aria-label={t("staff.hist.next")}
            disabled={history.month >= thisMonth}
            onClick={() => onMonth(shiftMonth(history.month, 1))}
          >
            <ChevronRightIcon />
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">{t("staff.hist.legend")}</p>
      </div>
      {rows.length === 0 ? (
        <EmptyState icon={<CalendarDaysIcon />} title={t("staff.hist.empty")} />
      ) : (
        <div className="overflow-x-auto rounded-xl border">
          <table className="text-xs" data-testid="history-grid">
            <thead className="bg-muted/50 text-muted-foreground">
              <tr>
                <th className="sticky left-0 bg-muted/90 px-3 py-2 text-left font-medium">
                  {t("staff.att.employee")}
                </th>
                {history.dates.map((d) => (
                  <th key={d} className="w-7 px-0.5 py-2 text-center font-medium tabular-nums">
                    {Number(d.slice(8))}
                  </th>
                ))}
                <th className="px-3 py-2 text-right font-medium whitespace-nowrap">
                  {t("staff.hist.totals")}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((r) => (
                <tr key={r.staff.id}>
                  <td className="sticky left-0 bg-card px-3 py-1.5">
                    <div className="font-medium whitespace-nowrap">{r.staff.name}</div>
                    <div className="text-muted-foreground">{r.staff.employeeCode}</div>
                  </td>
                  {r.days.map((s, i) => (
                    <td key={history.dates[i]} className="px-0.5 py-1.5 text-center">
                      {s && (
                        <span
                          title={
                            r.late[i]
                              ? t("staff.remark.late", { minutes: r.late[i]! })
                              : t(`staff.state.${s}` as MessageKey)
                          }
                          className={cn(
                            "inline-grid size-6 place-items-center rounded font-semibold",
                            CELL[s],
                            r.late[i]! > 0 && "ring-1 ring-warning",
                          )}
                        >
                          {t(`staff.short.${s}` as MessageKey)}
                        </span>
                      )}
                    </td>
                  ))}
                  <td className="tabular px-3 py-1.5 text-right whitespace-nowrap">
                    {r.totals.present} / {r.totals.halfDays} / {r.totals.absent} / {r.totals.leave}{" "}
                    / {r.totals.lateDays}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

