"use client";
import type { TeamState } from "@resovia/core/housekeeping";
import {
  Avatar,
  AvatarFallback,
  Banner,
  Button,
  Card,
  EmptyState,
  Input,
  NativeSelect,
  StatStrip,
  StatusChip,
  cn,
  initials,
} from "@resovia/ui";
import {
  BrushIcon,
  ChevronRightIcon,
  ClipboardCheckIcon,
  ClockIcon,
  HistoryIcon,
  LayoutGridIcon,
  ListIcon,
  ListChecksIcon,
  MoonIcon,
  PlusIcon,
  SearchIcon,
  ShieldCheckIcon,
  SparklesIcon,
  UserIcon,
  CircleCheckIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import * as React from "react";
import { useLocale, useT } from "@/i18n/client";
import { useToast } from "../bookings/toast";
import { businessDay, clock } from "../cashbox/format";
import { apiSend } from "../rooms-rates/client-api";
import { hkError, LiveDot, STATUS_TONE, useLiveRefresh } from "./shared";
import { AddTaskDialog, InspectDialog, TaskDialog } from "./task-dialogs";
import type { HkAbilities, HkBoard, HkTask } from "./types";

type T = ReturnType<typeof useT>;
type Locale = "en" | "bn";

export function TasksScreen({
  propertyId,
  board,
  abilities,
  view,
}: {
  propertyId: string;
  board: HkBoard;
  abilities: HkAbilities;
  view: "cards" | "list";
}) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const toast = useToast();
  const pathname = usePathname();
  const params = useSearchParams();
  const base = `/properties/${propertyId}`;
  const connected = useLiveRefresh(propertyId);
  const [open, setOpen] = React.useState<string | null>(null);
  const [inspecting, setInspecting] = React.useState<HkTask | null>(null);
  const [adding, setAdding] = React.useState(false);
  const [busy, startBusy] = React.useTransition();
  const refresh = React.useCallback(() => router.refresh(), [router]);
  const [q, setQ] = React.useState(params.get("q") ?? "");

  const setParam = (key: string, value: string | null) => {
    const next = new URLSearchParams(params.toString());
    if (value) next.set(key, value);
    else next.delete(key);
    router.replace(`${pathname}?${next.toString()}`);
  };
  React.useEffect(() => {
    const id = setTimeout(() => {
      if ((params.get("q") ?? "") !== q) setParam("q", q.trim() || null);
    }, 300);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only the typed text drives this
  }, [q]);

  const act = (task: HkTask, path: string, body: unknown) =>
    startBusy(async () => {
      const res = await apiSend("POST", `${base}/housekeeping/tasks/${task.id}/${path}`, body);
      if (!res.ok) toast({ tone: "danger", text: hkError(t, res) });
      refresh();
    });

  const zone = board.timeZone;
  const actions: CardActions = {
    abilities,
    staff: board.staff,
    busy,
    onOpen: (task) => setOpen(task.id),
    onInspect: (task) => setInspecting(task),
    onStart: (task) => act(task, "start", { expectedVersion: task.version }),
    onAssign: (task, userId) => act(task, "assign", { userId, expectedVersion: task.version }),
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
        <span>{t("housekeeping.subtitle", { date: businessDay(board.businessDate, locale) })}</span>
        <LiveDot connected={connected} t={t} />
      </div>

      <StatStrip
        items={[
          {
            icon: <ClockIcon className="size-4" />,
            label: t("housekeeping.pending"),
            value: board.summary.pending,
          },
          {
            icon: <BrushIcon className="size-4" />,
            label: t("housekeeping.cleaning"),
            value: board.summary.cleaning,
          },
          {
            icon: <ShieldCheckIcon className="size-4" />,
            label: t("housekeeping.awaitingInspection"),
            value: board.summary.awaitingInspection,
          },
          {
            icon: <CircleCheckIcon className="size-4" />,
            label: t("housekeeping.readyRooms"),
            value: board.summary.readyRooms,
          },
        ]}
      />

      {board.arrivingNotReady.length > 0 && (
        <Banner icon={<SparklesIcon className="size-4" />} title={t("housekeeping.arrivingTitle")}>
          <span data-testid="arriving-banner">
            {t("housekeeping.arrivingRest", { rooms: board.arrivingNotReady.join(", ") })}
          </span>
        </Banner>
      )}

      <section className="flex flex-col gap-2">
        <h2 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          {t("housekeeping.teamNow")}
        </h2>
        {board.team.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("housekeeping.teamEmpty")}</p>
        ) : (
          <div className="flex gap-3 overflow-x-auto pb-1" data-testid="team-now">
            {board.team.map((m) => (
              <Card key={m.id} className="flex min-w-56 items-center gap-3 px-4 py-3">
                <div className="relative">
                  <Avatar>
                    <AvatarFallback className="bg-primary/10 text-primary">
                      {initials(m.name)}
                    </AvatarFallback>
                  </Avatar>
                  <span
                    aria-hidden
                    className={cn(
                      "absolute -bottom-0.5 -left-0.5 size-2.5 rounded-full ring-2 ring-card",
                      STATE_DOT[m.state.kind],
                    )}
                  />
                </div>
                <div className="min-w-0 text-sm">
                  <div className="truncate font-medium">{m.name}</div>
                  <div className="truncate text-muted-foreground">{teamLine(t, m.state)}</div>
                </div>
              </Card>
            ))}
          </div>
        )}
      </section>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-56 flex-1">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t("housekeeping.search")}
            className="pl-9"
            aria-label={t("housekeeping.search")}
          />
        </div>
        <NativeSelect
          className="w-auto"
          value={params.get("staff") ?? ""}
          onChange={(e) => setParam("staff", e.target.value || null)}
          aria-label={t("housekeeping.allStaff")}
        >
          <option value="">{t("housekeeping.allStaff")}</option>
          {board.staff.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </NativeSelect>
        <Button variant="outline" asChild>
          <Link href="/housekeeping/tasks?view=history">
            <HistoryIcon /> {t("housekeeping.history")}
          </Link>
        </Button>
        <div className="flex rounded-lg border bg-card p-0.5">
          {(["cards", "list"] as const).map((v) => (
            <Button
              key={v}
              size="sm"
              variant={view === v ? "secondary" : "ghost"}
              aria-pressed={view === v}
              onClick={() => setParam("layout", v === "cards" ? null : v)}
            >
              {v === "cards" ? <LayoutGridIcon /> : <ListIcon />}
              {t(`housekeeping.${v}`)}
            </Button>
          ))}
        </div>
        {abilities.canInspect && (
          <Button
            variant="outline"
            disabled={busy}
            onClick={() =>
              startBusy(async () => {
                const res = await apiSend<{ created: string[]; skipped: number }>(
                  "POST",
                  `${base}/housekeeping/stay-over-tasks`,
                  {},
                );
                if (!res.ok) toast({ tone: "danger", text: hkError(t, res) });
                else
                  toast({
                    tone: "success",
                    text: t("housekeeping.stayOverDone", {
                      n: res.data.created.length,
                      skipped: res.data.skipped,
                    }),
                  });
                refresh();
              })
            }
          >
            <MoonIcon /> {t("housekeeping.stayOver")}
          </Button>
        )}
        {abilities.canWrite && (
          <Button onClick={() => setAdding(true)}>
            <PlusIcon /> {t("housekeeping.addTask")}
          </Button>
        )}
      </div>

      {board.tasks.length === 0 ? (
        <EmptyState
          icon={<ClipboardCheckIcon />}
          title={
            params.get("q") || params.get("staff")
              ? t("housekeeping.noMatch")
              : t("housekeeping.noTasks")
          }
          description={
            params.get("q") || params.get("staff") ? undefined : t("housekeeping.noTasksHint")
          }
        />
      ) : view === "cards" ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3" data-testid="task-cards">
          {board.tasks.map((task) => (
            <TaskCard
              key={task.id}
              task={task}
              zone={zone}
              locale={locale}
              t={t}
              actions={actions}
            />
          ))}
        </div>
      ) : (
        <TaskList tasks={board.tasks} zone={zone} locale={locale} t={t} actions={actions} />
      )}

      <TaskDialog
        base={base}
        taskId={open}
        open={open !== null}
        onOpenChange={(v) => !v && setOpen(null)}
        onChanged={refresh}
        staff={board.staff}
        abilities={abilities}
        timeZone={zone}
      />
      <InspectDialog
        base={base}
        task={inspecting}
        open={inspecting !== null}
        onOpenChange={(v) => !v && setInspecting(null)}
        onChanged={refresh}
      />
      <AddTaskDialog
        base={base}
        board={board}
        abilities={abilities}
        open={adding}
        onOpenChange={setAdding}
        onChanged={refresh}
      />
    </div>
  );
}

const STATE_DOT: Record<TeamState["kind"], string> = {
  cleaning: "bg-info",
  waiting_inspection: "bg-success",
  next: "bg-warning",
  free: "bg-neutral",
};

const teamLine = (t: T, s: TeamState) => {
  switch (s.kind) {
    case "cleaning":
      return t("housekeeping.stateCleaning", { room: s.roomNumber, done: s.done, total: s.total });
    case "waiting_inspection":
      return t("housekeeping.stateWaiting", { room: s.roomNumber });
    case "next":
      return t("housekeeping.stateNext", { room: s.roomNumber });
    case "free":
      return t("housekeeping.stateFree");
  }
};

type CardActions = {
  abilities: HkAbilities;
  staff: { id: string; name: string }[];
  busy: boolean;
  onOpen: (task: HkTask) => void;
  onInspect: (task: HkTask) => void;
  onStart: (task: HkTask) => void;
  onAssign: (task: HkTask, userId: string) => void;
};

const isMine = (task: HkTask, a: HkAbilities) =>
  a.canInspect || !task.assignee || task.assignee.id === a.userId;

const progressLine = (task: HkTask, zone: string, locale: Locale, t: T) => {
  if (task.status === "ready" && task.inspectedAt)
    return t("housekeeping.readyAt", { time: clock(task.inspectedAt, zone, locale) });
  if (task.finishedAt)
    return t("housekeeping.finishedAt", { time: clock(task.finishedAt, zone, locale) });
  if (task.startedAt)
    return t("housekeeping.startedAt", { time: clock(task.startedAt, zone, locale) });
  return t("housekeeping.notStarted");
};

/** The one button on a card: Assign…, Start cleaning, Checklist or Inspect. */
function PrimaryAction({ task, actions, t }: { task: HkTask; actions: CardActions; t: T }) {
  const a = actions.abilities;
  if (!a.canWrite) return null;
  // A supervisor hands unassigned work out; with no housekeepers on the team, they clean it.
  if (task.status === "pending" && !task.assignee && a.canInspect && actions.staff.length > 0) {
    return (
      <NativeSelect
        className="h-8 w-auto text-xs"
        defaultValue=""
        disabled={actions.busy}
        aria-label={t("housekeeping.assign")}
        onChange={(e) => e.target.value && actions.onAssign(task, e.target.value)}
      >
        <option value="" disabled>
          {t("housekeeping.assign")}
        </option>
        {actions.staff.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </NativeSelect>
    );
  }
  if ((task.status === "pending" || task.status === "assigned") && isMine(task, a)) {
    return (
      <Button
        variant="outline"
        size="sm"
        disabled={actions.busy}
        onClick={() => actions.onStart(task)}
      >
        {t("housekeeping.startCleaning")}
      </Button>
    );
  }
  if (task.status === "cleaning" && isMine(task, a)) {
    return (
      <Button variant="outline" size="sm" onClick={() => actions.onOpen(task)}>
        {t("housekeeping.checklist")}
      </Button>
    );
  }
  if (task.status === "awaiting_inspection" && a.canInspect) {
    return (
      <Button size="sm" onClick={() => actions.onInspect(task)}>
        {t("housekeeping.inspect")}
      </Button>
    );
  }
  return null;
}

function TaskCard({
  task,
  zone,
  locale,
  t,
  actions,
}: {
  task: HkTask;
  zone: string;
  locale: Locale;
  t: T;
  actions: CardActions;
}) {
  const urgent = task.guestArriving && task.status !== "ready" && task.status !== "cancelled";
  const pct = task.checklist.total === 0 ? 0 : (task.checklist.done / task.checklist.total) * 100;
  return (
    <Card
      className={cn(
        "flex flex-col gap-4 p-5",
        urgent && "border-warning/50 ring-1 ring-warning/30",
      )}
      data-testid={`task-${task.roomNumber}`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-lg font-semibold">
            {t("housekeeping.room", { number: task.roomNumber })}
          </div>
          <div className="text-sm text-muted-foreground">
            {task.roomTypeName}
            {task.floor !== null && ` · ${t("housekeeping.floor", { n: task.floor })}`}
            {" · "}
            {t(`housekeeping.type.${task.type}`)}
          </div>
        </div>
        <StatusChip tone={STATUS_TONE[task.status]} variant="plain" dot>
          {t(`housekeeping.status.${task.status}`)}
        </StatusChip>
      </div>

      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          {task.assignee ? (
            <Avatar>
              <AvatarFallback className="bg-primary/10 text-primary">
                {initials(task.assignee.name)}
              </AvatarFallback>
            </Avatar>
          ) : (
            <span className="flex size-9 items-center justify-center rounded-full border border-dashed text-muted-foreground">
              <UserIcon className="size-4" />
            </span>
          )}
          <div className="min-w-0 text-sm">
            <div className="truncate font-medium">
              {task.assignee?.name ?? t("housekeeping.notAssigned")}
            </div>
            <div className="truncate text-muted-foreground">
              {task.assignee
                ? progressLine(task, zone, locale, t)
                : t("housekeeping.assignSomeone")}
            </div>
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1 text-sm">
          <span className="inline-flex items-center gap-1 text-muted-foreground">
            <ClockIcon className="size-3.5" />
            {t("housekeeping.due", { time: clock(task.dueAt, zone, locale) })}
          </span>
          {urgent && (
            <StatusChip tone="warning" className="text-xs">
              {t("housekeeping.guestArriving")}
            </StatusChip>
          )}
        </div>
      </div>

      {task.inspectionNote && task.status === "cleaning" && (
        <p className="rounded-md bg-danger/8 px-3 py-1.5 text-sm text-danger">
          {t("housekeeping.failedNote", { note: task.inspectionNote })}
        </p>
      )}

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between text-sm">
          <span className="inline-flex items-center gap-1.5 text-muted-foreground">
            <ListChecksIcon className="size-4" /> {t("housekeeping.checklist")}
          </span>
          <span className="tabular text-muted-foreground">
            {t("housekeeping.checklistDone", task.checklist)}
          </span>
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-muted">
          <div
            className="h-full rounded-full bg-primary transition-[width]"
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 border-t pt-3">
        <button
          type="button"
          onClick={() => actions.onOpen(task)}
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          {t("housekeeping.viewTask")} <ChevronRightIcon className="size-4" />
        </button>
        <PrimaryAction task={task} actions={actions} t={t} />
      </div>
    </Card>
  );
}

function TaskList({
  tasks,
  zone,
  locale,
  t,
  actions,
}: {
  tasks: HkTask[];
  zone: string;
  locale: Locale;
  t: T;
  actions: CardActions;
}) {
  return (
    <Card className="overflow-x-auto p-0">
      <table className="w-full text-sm" data-testid="task-list">
        <thead className="border-b text-left text-xs text-muted-foreground">
          <tr>
            <th className="px-4 py-2.5 font-medium">{t("housekeeping.col.room")}</th>
            <th className="px-4 py-2.5 font-medium">{t("housekeeping.col.task")}</th>
            <th className="px-4 py-2.5 font-medium">{t("housekeeping.col.status")}</th>
            <th className="px-4 py-2.5 font-medium">{t("housekeeping.col.assignee")}</th>
            <th className="px-4 py-2.5 font-medium">{t("housekeeping.col.due")}</th>
            <th className="px-4 py-2.5 font-medium">{t("housekeeping.col.checklist")}</th>
            <th className="px-4 py-2.5" />
          </tr>
        </thead>
        <tbody className="divide-y">
          {tasks.map((task) => (
            <tr
              key={task.id}
              className={cn(task.guestArriving && task.status !== "ready" && "bg-highlight/50")}
            >
              <td className="px-4 py-2.5">
                <button
                  type="button"
                  className="font-semibold hover:underline"
                  onClick={() => actions.onOpen(task)}
                >
                  {task.roomNumber}
                </button>
                <div className="text-xs text-muted-foreground">{task.roomTypeName}</div>
              </td>
              <td className="px-4 py-2.5">{t(`housekeeping.type.${task.type}`)}</td>
              <td className="px-4 py-2.5">
                <StatusChip tone={STATUS_TONE[task.status]} variant="plain" dot>
                  {t(`housekeeping.status.${task.status}`)}
                </StatusChip>
              </td>
              <td className="px-4 py-2.5">{task.assignee?.name ?? "—"}</td>
              <td className="tabular px-4 py-2.5">
                {clock(task.dueAt, zone, locale)}
                {task.guestArriving && task.status !== "ready" && (
                  <StatusChip tone="warning" className="ml-2 text-xs">
                    {t("housekeeping.guestArriving")}
                  </StatusChip>
                )}
              </td>
              <td className="tabular px-4 py-2.5">
                {t("housekeeping.checklistDone", task.checklist)}
              </td>
              <td className="px-4 py-2.5 text-right">
                <PrimaryAction task={task} actions={actions} t={t} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
