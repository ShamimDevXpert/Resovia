import {
  arrivingNotReady,
  checklistProgress,
  sortByPriority,
  summarize,
  teamNow,
  type HkTaskSource,
  type HkTaskStatus,
  type HkTaskType,
  type TeamState,
} from "@resovia/core/housekeeping";
import type { IsoDate } from "@resovia/core/rates";
import { and, count, desc, eq, inArray, or, sql } from "drizzle-orm";
import type { Tx } from "../client";
import { hkTasks } from "../schema/housekeeping";
import { roomTypes, rooms } from "../schema/rooms";
import { HkError } from "./errors";
import { propertyClock } from "./room-status";
import { HOUSEKEEPER_ROLES, listStaff, namesOf } from "./staff";
import { arrivingRoomIds, taskItems } from "./tasks";

export type Person = { id: string; name: string };

export type TaskView = {
  id: string;
  roomId: string;
  roomNumber: string;
  roomTypeName: string;
  floor: number | null;
  type: HkTaskType;
  status: HkTaskStatus;
  source: HkTaskSource;
  businessDate: IsoDate;
  dueAt: string;
  assignee: Person | null;
  startedAt: string | null;
  finishedAt: string | null;
  inspectedAt: string | null;
  inspector: Person | null;
  inspectionNote: string | null;
  failCount: number;
  note: string | null;
  guestArriving: boolean;
  checklist: { done: number; total: number };
  version: number;
  updatedAt: string;
};

const OPEN: HkTaskStatus[] = ["pending", "assigned", "cleaning", "awaiting_inspection"];

const roomInfo = async (tx: Tx, propertyId: string) => {
  const rows = await tx
    .select({
      id: rooms.id,
      number: rooms.number,
      floor: rooms.floor,
      status: rooms.status,
      isActive: rooms.isActive,
      roomTypeName: roomTypes.name,
    })
    .from(rooms)
    .innerJoin(roomTypes, eq(roomTypes.id, rooms.roomTypeId))
    .where(eq(rooms.propertyId, propertyId));
  return new Map(rows.map((r) => [r.id, r]));
};

const toViews = async (
  tx: Tx,
  propertyId: string,
  rows: (typeof hkTasks.$inferSelect)[],
  arriving: Set<string>,
): Promise<TaskView[]> => {
  const roomMap = await roomInfo(tx, propertyId);
  const items = await taskItems(
    tx,
    rows.map((r) => r.id),
  );
  const names = await namesOf(
    tx,
    rows.flatMap((r) => [r.assignedTo, r.inspectedBy]),
  );
  const person = (id: string | null): Person | null =>
    id ? { id, name: names.get(id) ?? "—" } : null;
  return rows.map((t) => {
    const room = roomMap.get(t.roomId);
    return {
      id: t.id,
      roomId: t.roomId,
      roomNumber: room?.number ?? "?",
      roomTypeName: room?.roomTypeName ?? "",
      floor: room?.floor ?? null,
      type: t.taskType,
      status: t.status,
      source: t.source,
      businessDate: t.businessDate,
      dueAt: t.dueAt.toISOString(),
      assignee: person(t.assignedTo),
      startedAt: t.startedAt?.toISOString() ?? null,
      finishedAt: t.finishedAt?.toISOString() ?? null,
      inspectedAt: t.inspectedAt?.toISOString() ?? null,
      inspector: person(t.inspectedBy),
      inspectionNote: t.inspectionNote,
      failCount: t.failCount,
      note: t.note,
      guestArriving: arriving.has(t.roomId),
      checklist: checklistProgress(items.filter((i) => i.taskId === t.id)),
      version: t.version,
      updatedAt: t.updatedAt.toISOString(),
    };
  });
};

const matches = (task: TaskView, q: string) => {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  return [task.roomNumber, task.roomTypeName, task.assignee?.name ?? ""].some((s) =>
    s.toLowerCase().includes(needle),
  );
};

/**
 * The Tasks tab: summary strip, "Guest arriving, room not ready" banner,
 * "Team now" strip and the task list in priority order. Shows every open task
 * plus the ones finished on today's business date.
 */
export const getTaskBoard = async (
  tx: Tx,
  propertyId: string,
  filter: { staffId?: string; q?: string } = {},
) => {
  const { today, timeZone } = await propertyClock(tx, propertyId);
  const rows = await tx
    .select()
    .from(hkTasks)
    .where(
      and(
        eq(hkTasks.propertyId, propertyId),
        or(
          inArray(hkTasks.status, OPEN),
          and(eq(hkTasks.status, "ready"), eq(hkTasks.businessDate, today)),
        ),
      ),
    );
  const roomMap = await roomInfo(tx, propertyId);
  const arriving = await arrivingRoomIds(tx, propertyId, today);
  const all = sortByPriority(await toViews(tx, propertyId, rows, arriving));
  const staff = await listStaff(tx, propertyId, HOUSEKEEPER_ROLES);
  // Anyone holding an open task shows in the strip, even if not a housekeeper.
  const extra = all
    .filter((t) => t.assignee && OPEN.includes(t.status))
    .map((t) => t.assignee!)
    .filter(
      (p, i, arr) => !staff.some((s) => s.id === p.id) && arr.findIndex((x) => x.id === p.id) === i,
    );
  const team = teamNow(
    [...staff.map((s) => ({ id: s.id, name: s.name })), ...extra],
    all.map((t) => ({ ...t, assignedTo: t.assignee?.id ?? null })),
  );
  const roomsList = [...roomMap.values()];
  const tasks = all.filter(
    (t) => (!filter.staffId || t.assignee?.id === filter.staffId) && matches(t, filter.q ?? ""),
  );
  return {
    businessDate: today,
    timeZone,
    summary: summarize(all, roomsList),
    arrivingNotReady: arrivingNotReady(
      roomsList
        .filter((r) => r.isActive)
        .map((r) => ({ number: r.number, status: r.status, guestArriving: arriving.has(r.id) })),
    ),
    team: team.map((m) => ({ id: m.id, name: m.name, state: m.state as TeamState })),
    staff: staff.map((s) => ({ id: s.id, name: s.name })),
    rooms: roomsList
      .filter((r) => r.isActive)
      .map((r) => ({ id: r.id, number: r.number, status: r.status, roomTypeName: r.roomTypeName }))
      .sort((a, b) => a.number.localeCompare(b.number, "en", { numeric: true })),
    tasks,
  };
};

/** Finished and cancelled tasks, newest first. */
export const listTaskHistory = async (
  tx: Tx,
  propertyId: string,
  f: {
    from?: IsoDate;
    to?: IsoDate;
    staffId?: string;
    q?: string;
    page?: number;
    pageSize?: number;
  } = {},
) => {
  const page = f.page ?? 1;
  const pageSize = f.pageSize ?? 50;
  const conds = [
    eq(hkTasks.propertyId, propertyId),
    inArray(hkTasks.status, ["ready", "cancelled"] as HkTaskStatus[]),
  ];
  if (f.from) conds.push(sql`${hkTasks.businessDate} >= ${f.from}`);
  if (f.to) conds.push(sql`${hkTasks.businessDate} <= ${f.to}`);
  if (f.staffId) conds.push(eq(hkTasks.assignedTo, f.staffId));
  if (f.q?.trim()) {
    const like = `%${f.q.trim().replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
    conds.push(
      sql`${hkTasks.roomId} in (select id from rooms where property_id = ${propertyId} and number ilike ${like})`,
    );
  }
  const where = and(...conds);
  const [{ n } = { n: 0 }] = await tx.select({ n: count() }).from(hkTasks).where(where);
  const rows = await tx
    .select()
    .from(hkTasks)
    .where(where)
    .orderBy(desc(hkTasks.businessDate), desc(hkTasks.updatedAt))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  return {
    page,
    pageSize,
    total: Number(n),
    items: await toViews(tx, propertyId, rows, new Set()),
  };
};

/** One task with its checklist. */
export const getTaskDetail = async (tx: Tx, propertyId: string, taskId: string) => {
  const [row] = await tx
    .select()
    .from(hkTasks)
    .where(and(eq(hkTasks.id, taskId), eq(hkTasks.propertyId, propertyId)));
  if (!row) throw new HkError("not_found", "Task not found.");
  const { today } = await propertyClock(tx, propertyId);
  const arriving = await arrivingRoomIds(tx, propertyId, today, [row.roomId]);
  const [view] = await toViews(tx, propertyId, [row], arriving);
  const items = await taskItems(tx, [row.id]);
  const names = await namesOf(
    tx,
    items.map((i) => i.doneBy),
  );
  return {
    ...view!,
    items: items.map((i) => ({
      id: i.id,
      label: i.label,
      done: i.done,
      doneBy: i.doneBy ? { id: i.doneBy, name: names.get(i.doneBy) ?? "—" } : null,
      doneAt: i.doneAt?.toISOString() ?? null,
    })),
  };
};
