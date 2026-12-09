import {
  canFinish,
  isOpenStatus,
  needsStayOver,
  nextStatus,
  roomStateFor,
  taskDueAt,
  type HkAction,
  type HkTaskSource,
  type HkTaskStatus,
  type HkTaskType,
} from "@resovia/core/housekeeping";
import type { IsoDate } from "@resovia/core/rates";
import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import type { Tx } from "../client";
import { appendEvent } from "../bookings/context";
import { bookingRooms, bookings } from "../schema/bookings";
import { hkTaskItems, hkTasks } from "../schema/housekeeping";
import { rooms } from "../schema/rooms";
import { ensureChecklistTemplates, templateFor, type HkCtx, type Language } from "./checklists";
import { HkError } from "./errors";
import { propertyClock } from "./room-status";
import { HOUSEKEEPER_ROLES, listStaff } from "./staff";

/** Who is acting. `canManage` = may act on anyone's task (housekeeping:inspect). */
export type HkActor = HkCtx & { canManage: boolean; language?: Language };

type TaskRow = typeof hkTasks.$inferSelect;

const OPEN: HkTaskStatus[] = ["pending", "assigned", "cleaning", "awaiting_inspection"];
const NOT_ARRIVED = ["tentative", "confirmed"] as const;

export const emitTask = (
  tx: Tx,
  ctx: HkCtx,
  task: Pick<TaskRow, "id" | "propertyId" | "version">,
) =>
  appendEvent(tx, {
    tenantId: ctx.tenantId,
    propertyId: task.propertyId,
    topic: "housekeeping.task_changed",
    entityId: task.id,
    version: task.version,
    actorUserId: ctx.userId,
  });

/** Room ids, among `roomIds`, with a guest due to check in on `date` who has not arrived. */
export const arrivingRoomIds = async (
  tx: Tx,
  propertyId: string,
  date: IsoDate,
  roomIds?: string[],
): Promise<Set<string>> => {
  if (roomIds && roomIds.length === 0) return new Set();
  const rows = await tx
    .select({ roomId: bookingRooms.roomId })
    .from(bookingRooms)
    .innerJoin(bookings, eq(bookings.id, bookingRooms.bookingId))
    .where(
      and(
        eq(bookingRooms.propertyId, propertyId),
        eq(bookingRooms.checkIn, date),
        inArray(bookings.status, [...NOT_ARRIVED]),
        sql`${bookingRooms.roomId} is not null`,
        roomIds ? inArray(bookingRooms.roomId, roomIds) : undefined,
      ),
    );
  return new Set(rows.map((r) => r.roomId!));
};

export const openTaskFor = async (tx: Tx, roomId: string) => {
  const [row] = await tx
    .select()
    .from(hkTasks)
    .where(and(eq(hkTasks.roomId, roomId), inArray(hkTasks.status, OPEN)))
    .for("update");
  return row;
};

/**
 * Creates a task with a snapshot of the matching checklist. A room has at most
 * one open task: when it already has one, this refuses with open_task_exists
 * (callers that want "replace" or "skip" check first).
 */
export const createTask = async (
  tx: Tx,
  ctx: HkCtx & { language?: Language },
  input: {
    propertyId: string;
    roomId: string;
    type: HkTaskType;
    source: HkTaskSource;
    sourceId?: string | null;
    note?: string | null;
    assignedTo?: string | null;
    businessDate?: IsoDate;
  },
): Promise<TaskRow> => {
  const [room] = await tx
    .select()
    .from(rooms)
    .where(and(eq(rooms.id, input.roomId), eq(rooms.propertyId, input.propertyId)));
  if (!room) throw new HkError("not_found", "Room not found.");
  const existing = await openTaskFor(tx, room.id);
  if (existing) {
    throw new HkError("open_task_exists", `Room ${room.number} already has an open task.`, {
      taskId: existing.id,
    });
  }
  if (input.assignedTo) await assertAssignable(tx, input.propertyId, input.assignedTo);

  const clock = await propertyClock(tx, input.propertyId);
  const businessDate = input.businessDate ?? clock.today;
  const arriving = (await arrivingRoomIds(tx, input.propertyId, businessDate, [room.id])).has(
    room.id,
  );
  const now = new Date();
  await ensureChecklistTemplates(tx, ctx, input.propertyId, ctx.language);
  const template = await templateFor(tx, input.propertyId, input.type, room.roomTypeId);
  const [task] = await tx
    .insert(hkTasks)
    .values({
      tenantId: ctx.tenantId,
      propertyId: input.propertyId,
      roomId: room.id,
      taskType: input.type,
      status: input.assignedTo ? "assigned" : "pending",
      source: input.source,
      sourceId: input.sourceId ?? null,
      businessDate,
      dueAt: taskDueAt({
        type: input.type,
        createdAt: now,
        arrivalToday: arriving,
        businessDate,
        checkInTime: clock.checkInTime,
        timeZone: clock.timeZone,
      }),
      templateId: template?.id ?? null,
      note: input.note?.trim() || null,
      assignedTo: input.assignedTo ?? null,
      assignedAt: input.assignedTo ? now : null,
      createdBy: ctx.userId,
    })
    .returning();
  const items = template?.items ?? [];
  if (items.length > 0) {
    await tx.insert(hkTaskItems).values(
      items.map((item, position) => ({
        tenantId: ctx.tenantId,
        taskId: task!.id,
        position,
        label: item.label,
      })),
    );
  }
  if (input.type !== "stay_over" && room.housekeepingStatus !== "dirty") {
    await tx
      .update(rooms)
      .set({ housekeepingStatus: "dirty", updatedAt: now })
      .where(eq(rooms.id, room.id));
  }
  await emitTask(tx, ctx, task!);
  return task!;
};

/**
 * Check-out seam, called inside the check-out transaction for each room. An
 * open checkout task is kept (safe to repeat); any other open task for the room
 * (a stay-over from the night audit, say) is cancelled and replaced.
 */
export const createCheckoutTask = async (
  tx: Tx,
  ctx: HkCtx,
  input: { propertyId: string; roomId: string; bookingId: string },
) => {
  const existing = await openTaskFor(tx, input.roomId);
  if (existing?.taskType === "checkout") return existing;
  if (existing) await closeAsCancelled(tx, ctx, existing, "Replaced by check-out cleaning");
  return createTask(tx, ctx, {
    propertyId: input.propertyId,
    roomId: input.roomId,
    type: "checkout",
    source: "checkout",
    sourceId: input.bookingId,
  });
};

/**
 * Night audit seam: a stay-over task for every in-house stay that needs one on
 * `businessDate` (see needsStayOver). Rooms with an open task, or with a
 * stay-over already done that day, are skipped, so a re-run creates nothing new. Until the night audit module exists, the API
 * exposes this as POST /housekeeping/stay-over-tasks (the "Stay-over tasks"
 * button); the night audit will call it with the date it opens.
 */
export const createStayOverTasks = async (
  tx: Tx,
  ctx: HkCtx & { language?: Language },
  input: { propertyId: string; businessDate?: IsoDate },
) => {
  const businessDate = input.businessDate ?? (await propertyClock(tx, input.propertyId)).today;
  const stays = await tx
    .select({
      roomId: bookingRooms.roomId,
      checkIn: bookingRooms.checkIn,
      checkOut: bookingRooms.checkOut,
      bookingId: bookings.id,
      bookingStatus: bookings.status,
    })
    .from(bookingRooms)
    .innerJoin(bookings, eq(bookings.id, bookingRooms.bookingId))
    .where(
      and(
        eq(bookingRooms.propertyId, input.propertyId),
        eq(bookings.status, "checked_in"),
        sql`${bookingRooms.roomId} is not null`,
        sql`${bookingRooms.checkIn} < ${businessDate}`,
        sql`${bookingRooms.checkOut} > ${businessDate}`,
      ),
    );
  const due = stays.filter((s) => needsStayOver(s, businessDate));
  const roomIds = [...new Set(due.map((s) => s.roomId!))];
  const busy = new Set(
    roomIds.length === 0
      ? []
      : (
          await tx
            .select({ roomId: hkTasks.roomId })
            .from(hkTasks)
            .where(
              and(
                inArray(hkTasks.roomId, roomIds),
                or(
                  inArray(hkTasks.status, OPEN),
                  // Already serviced (or skipped) for this date: once a day.
                  and(
                    eq(hkTasks.taskType, "stay_over"),
                    eq(hkTasks.businessDate, businessDate),
                    sql`${hkTasks.status} <> 'cancelled'`,
                  ),
                ),
              ),
            )
        ).map((r) => r.roomId),
  );
  const created: string[] = [];
  for (const roomId of roomIds) {
    if (busy.has(roomId)) continue;
    const stay = due.find((s) => s.roomId === roomId)!;
    const task = await createTask(tx, ctx, {
      propertyId: input.propertyId,
      roomId,
      type: "stay_over",
      source: "night_audit",
      sourceId: stay.bookingId,
      businessDate,
    });
    created.push(task.id);
  }
  return { businessDate, created, skipped: roomIds.length - created.length };
};

/* ---------- transitions ---------- */

const lockTask = async (tx: Tx, propertyId: string, taskId: string, expectedVersion?: number) => {
  const [task] = await tx
    .select()
    .from(hkTasks)
    .where(and(eq(hkTasks.id, taskId), eq(hkTasks.propertyId, propertyId)))
    .for("update");
  if (!task) throw new HkError("not_found", "Task not found.");
  if (expectedVersion !== undefined && expectedVersion !== task.version) {
    throw new HkError("stale_version", "This task changed a moment ago. Reload and try again.");
  }
  return task;
};

const refuse = (task: TaskRow, action: HkAction): never => {
  throw new HkError(
    "transition_refused",
    `A ${task.status.replace("_", " ")} task cannot ${action}.`,
    {
      status: task.status,
      action,
    },
  );
};

/** Housekeepers act on their own tasks and unassigned ones; supervisors on any. */
const assertMine = (task: TaskRow, actor: HkActor) => {
  if (actor.canManage) return;
  if (task.assignedTo && task.assignedTo !== actor.userId) {
    throw new HkError("not_your_task", "This task is assigned to someone else.");
  }
};

const assertAssignable = async (tx: Tx, propertyId: string, userId: string) => {
  const staff = await listStaff(tx, propertyId, [
    ...HOUSEKEEPER_ROLES,
    "manager",
    "owner",
    "maintenance",
  ]);
  if (!staff.some((s) => s.id === userId)) {
    throw new HkError("not_assignable", "That person cannot take housekeeping tasks here.");
  }
};

/** Writes the new status, moves the room's state with it and publishes the change. */
const applyStatus = async (
  tx: Tx,
  actor: HkCtx,
  task: TaskRow,
  status: HkTaskStatus,
  extra: Partial<typeof hkTasks.$inferInsert> = {},
) => {
  const now = new Date();
  const [after] = await tx
    .update(hkTasks)
    .set({ ...extra, status, version: task.version + 1, updatedAt: now })
    .where(eq(hkTasks.id, task.id))
    .returning();
  const [room] = await tx.select().from(rooms).where(eq(rooms.id, task.roomId));
  if (room) {
    const next = roomStateFor(status, task.taskType, room);
    if (next.housekeepingStatus || next.status) {
      await tx
        .update(rooms)
        .set({
          ...(next.housekeepingStatus ? { housekeepingStatus: next.housekeepingStatus } : {}),
          ...(next.status ? { status: next.status } : {}),
          updatedAt: now,
        })
        .where(eq(rooms.id, room.id));
    }
  }
  await emitTask(tx, actor, after!);
  return { before: task, after: after! };
};

const closeAsCancelled = (tx: Tx, ctx: HkCtx, task: TaskRow, note: string) =>
  applyStatus(tx, ctx, task, "cancelled", {
    cancelledAt: new Date(),
    note: task.note ? `${task.note}\n${note}` : note,
  });

export const assignTask = async (
  tx: Tx,
  actor: HkActor,
  input: { propertyId: string; taskId: string; userId: string | null; expectedVersion?: number },
) => {
  const task = await lockTask(tx, input.propertyId, input.taskId, input.expectedVersion);
  assertMine(task, actor);
  // A housekeeper may take an unassigned task for themselves; reassigning is for supervisors.
  if (!actor.canManage && input.userId !== actor.userId) {
    throw new HkError("not_your_task", "Only a supervisor can assign tasks to someone else.");
  }
  if (input.userId === null) {
    const status = nextStatus(task.status, "unassign", task.taskType) ?? refuse(task, "unassign");
    return applyStatus(tx, actor, task, status, { assignedTo: null, assignedAt: null });
  }
  if (task.status === "cleaning" || task.status === "awaiting_inspection") {
    // Hand over a task in progress without changing its status.
    if (!actor.canManage) refuse(task, "assign");
    await assertAssignable(tx, input.propertyId, input.userId);
    return applyStatus(tx, actor, task, task.status, {
      assignedTo: input.userId,
      assignedAt: new Date(),
    });
  }
  const status = nextStatus(task.status, "assign", task.taskType) ?? refuse(task, "assign");
  await assertAssignable(tx, input.propertyId, input.userId);
  return applyStatus(tx, actor, task, status, { assignedTo: input.userId, assignedAt: new Date() });
};

export const startTask = async (
  tx: Tx,
  actor: HkActor,
  input: { propertyId: string; taskId: string; expectedVersion?: number },
) => {
  const task = await lockTask(tx, input.propertyId, input.taskId, input.expectedVersion);
  assertMine(task, actor);
  const status = nextStatus(task.status, "start", task.taskType) ?? refuse(task, "start");
  const now = new Date();
  return applyStatus(tx, actor, task, status, {
    startedAt: task.startedAt ?? now,
    ...(task.assignedTo ? {} : { assignedTo: actor.userId, assignedAt: now }),
  });
};

export const setTaskItem = async (
  tx: Tx,
  actor: HkActor,
  input: { propertyId: string; taskId: string; itemId: string; done: boolean },
) => {
  const task = await lockTask(tx, input.propertyId, input.taskId);
  assertMine(task, actor);
  if (task.status !== "cleaning") {
    throw new HkError("transition_refused", "Start cleaning before ticking the checklist.");
  }
  const [item] = await tx
    .update(hkTaskItems)
    .set(
      input.done
        ? { done: true, doneBy: actor.userId, doneAt: new Date() }
        : { done: false, doneBy: null, doneAt: null },
    )
    .where(and(eq(hkTaskItems.id, input.itemId), eq(hkTaskItems.taskId, task.id)))
    .returning();
  if (!item) throw new HkError("not_found", "Checklist item not found.");
  const [after] = await tx
    .update(hkTasks)
    .set({ version: task.version + 1, updatedAt: new Date() })
    .where(eq(hkTasks.id, task.id))
    .returning();
  await emitTask(tx, actor, after!);
  return { item, version: after!.version };
};

export const finishTask = async (
  tx: Tx,
  actor: HkActor,
  input: { propertyId: string; taskId: string; expectedVersion?: number },
) => {
  const task = await lockTask(tx, input.propertyId, input.taskId, input.expectedVersion);
  assertMine(task, actor);
  const status = nextStatus(task.status, "finish", task.taskType) ?? refuse(task, "finish");
  const items = await tx.select().from(hkTaskItems).where(eq(hkTaskItems.taskId, task.id));
  if (!canFinish(items)) {
    throw new HkError("checklist_incomplete", "Tick every checklist item before finishing.", {
      remaining: items.filter((i) => !i.done).length,
    });
  }
  return applyStatus(tx, actor, task, status, { finishedAt: new Date() });
};

/**
 * Inspection. Pass: the task is ready and a vacant room becomes vacant clean
 * (Ready). Fail: back to cleaning with the inspector's note; the items the
 * inspector names are unticked so the housekeeper redoes them.
 */
export const inspectTask = async (
  tx: Tx,
  actor: HkActor,
  input: {
    propertyId: string;
    taskId: string;
    result: "pass" | "fail";
    note?: string | null;
    reopenItemIds?: string[];
    expectedVersion?: number;
  },
) => {
  const task = await lockTask(tx, input.propertyId, input.taskId, input.expectedVersion);
  const status = nextStatus(task.status, input.result, task.taskType) ?? refuse(task, input.result);
  const note = input.note?.trim() || null;
  const now = new Date();
  if (input.result === "fail") {
    if (!note) throw new HkError("invalid_request", "Say what needs redoing.");
    if (input.reopenItemIds && input.reopenItemIds.length > 0) {
      await tx
        .update(hkTaskItems)
        .set({ done: false, doneBy: null, doneAt: null })
        .where(and(eq(hkTaskItems.taskId, task.id), inArray(hkTaskItems.id, input.reopenItemIds)));
    }
    return applyStatus(tx, actor, task, status, {
      inspectedAt: now,
      inspectedBy: actor.userId,
      inspectionNote: note,
      failCount: task.failCount + 1,
      finishedAt: null,
    });
  }
  return applyStatus(tx, actor, task, status, {
    inspectedAt: now,
    inspectedBy: actor.userId,
    inspectionNote: note,
  });
};

export const cancelTask = async (
  tx: Tx,
  actor: HkActor,
  input: { propertyId: string; taskId: string; reason?: string | null; expectedVersion?: number },
) => {
  const task = await lockTask(tx, input.propertyId, input.taskId, input.expectedVersion);
  if (!actor.canManage) throw new HkError("not_your_task", "Only a supervisor can cancel a task.");
  if (!isOpenStatus(task.status)) refuse(task, "cancel");
  return closeAsCancelled(tx, actor, task, input.reason?.trim() || "Cancelled");
};

export const taskItems = (tx: Tx, taskIds: string[]) =>
  taskIds.length === 0
    ? Promise.resolve([] as (typeof hkTaskItems.$inferSelect)[])
    : tx
        .select()
        .from(hkTaskItems)
        .where(inArray(hkTaskItems.taskId, taskIds))
        .orderBy(asc(hkTaskItems.taskId), asc(hkTaskItems.position));
