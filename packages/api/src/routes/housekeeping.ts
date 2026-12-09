import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import {
  HK_TASK_SOURCES,
  HK_TASK_STATUSES,
  HK_TASK_TYPES,
  MAINTENANCE_CATEGORIES,
  MAINTENANCE_PRIORITIES,
  MAINTENANCE_STATUSES,
} from "@resovia/core/housekeeping";
import { isIsoDate } from "@resovia/core/rates";
import {
  assignTask,
  assignTicket,
  blockTicketRoom,
  cancelTask,
  changeTicket,
  createChecklistTemplate,
  createStayOverTasks,
  createTask,
  createTicket,
  deleteChecklistTemplate,
  ensureChecklistTemplates,
  finishTask,
  getTaskBoard,
  getTaskDetail,
  HkError,
  inspectTask,
  listChecklistTemplates,
  listTaskHistory,
  listTickets,
  setTaskItem,
  startTask,
  updateChecklistTemplate,
  enqueuePush,
  hkTaskPushTargets,
  type HkActor,
  type Tx,
} from "@resovia/db";
import type { Context } from "hono";
import { ApiError } from "../lib/errors";
import { moduleGuard } from "../lib/module-guard";
import { deliverPushSoon } from "../lib/push";
import type { AppEnv } from "../types";
import { errorResponses } from "./schemas";

/* ---------- schemas ---------- */

const IsoDate = z
  .string()
  .refine(isIsoDate, "Use a YYYY-MM-DD date")
  .openapi({ example: "2026-11-10" });
const pathParam = (name: string) => z.uuid().openapi({ param: { name, in: "path" } });
const PropertyParams = z.object({ propertyId: pathParam("propertyId") });
const TaskParams = PropertyParams.extend({ taskId: pathParam("taskId") });
const ItemParams = TaskParams.extend({ itemId: pathParam("itemId") });
const TemplateParams = PropertyParams.extend({ templateId: pathParam("templateId") });
const TicketParams = PropertyParams.extend({ ticketId: pathParam("ticketId") });

const ok = <T extends z.ZodType>(schema: T, description = "OK") => ({
  content: { "application/json": { schema } },
  description,
});
const body = <T extends z.ZodType>(schema: T) => ({
  body: { content: { "application/json": { schema } }, required: true },
});

const Person = z.object({ id: z.string(), name: z.string() });
const TaskType = z.enum(HK_TASK_TYPES);
const ExpectedVersion = z.number().int().min(1).optional();

const TaskSchema = z
  .object({
    id: z.uuid(),
    roomId: z.uuid(),
    roomNumber: z.string(),
    roomTypeName: z.string(),
    floor: z.number().nullable(),
    type: TaskType,
    status: z.enum(HK_TASK_STATUSES),
    source: z.enum(HK_TASK_SOURCES),
    businessDate: IsoDate,
    dueAt: z.string(),
    assignee: Person.nullable(),
    startedAt: z.string().nullable(),
    finishedAt: z.string().nullable(),
    inspectedAt: z.string().nullable(),
    inspector: Person.nullable(),
    inspectionNote: z.string().nullable(),
    failCount: z.number().int(),
    note: z.string().nullable(),
    guestArriving: z.boolean(),
    checklist: z.object({ done: z.number().int(), total: z.number().int() }),
    version: z.number().int(),
    updatedAt: z.string(),
  })
  .openapi("HousekeepingTask");

const TaskDetailSchema = TaskSchema.extend({
  items: z.array(
    z.object({
      id: z.uuid(),
      label: z.string(),
      done: z.boolean(),
      doneBy: Person.nullable(),
      doneAt: z.string().nullable(),
    }),
  ),
}).openapi("HousekeepingTaskDetail");

const TeamStateSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("cleaning"),
    roomNumber: z.string(),
    done: z.number(),
    total: z.number(),
  }),
  z.object({ kind: z.literal("waiting_inspection"), roomNumber: z.string() }),
  z.object({ kind: z.literal("next"), roomNumber: z.string() }),
  z.object({ kind: z.literal("free") }),
]);

const BoardSchema = z
  .object({
    businessDate: IsoDate,
    timeZone: z.string(),
    summary: z.object({
      pending: z.number().int(),
      cleaning: z.number().int(),
      awaitingInspection: z.number().int(),
      readyRooms: z.number().int(),
    }),
    arrivingNotReady: z.array(z.string()),
    team: z.array(Person.extend({ state: TeamStateSchema })),
    staff: z.array(Person),
    rooms: z.array(
      z.object({
        id: z.uuid(),
        number: z.string(),
        status: z.string(),
        roomTypeName: z.string(),
      }),
    ),
    tasks: z.array(TaskSchema),
  })
  .openapi("HousekeepingBoard");

const HistorySchema = z
  .object({
    page: z.number(),
    pageSize: z.number(),
    total: z.number(),
    items: z.array(TaskSchema),
  })
  .openapi("HousekeepingHistory");

const TransitionResult = z.object({
  id: z.uuid(),
  status: z.enum(HK_TASK_STATUSES),
  version: z.number(),
});

const ChecklistItem = z.object({ label: z.string().trim().min(1).max(200) });
const TemplateSchema = z
  .object({
    id: z.uuid(),
    taskType: TaskType,
    roomTypeId: z.uuid().nullable(),
    roomTypeName: z.string().nullable(),
    name: z.string(),
    items: z.array(z.object({ label: z.string() })),
    isActive: z.boolean(),
    version: z.number().int(),
    updatedAt: z.string(),
  })
  .openapi("ChecklistTemplate");

const TicketSchema = z
  .object({
    id: z.uuid(),
    number: z.string(),
    room: z.object({ id: z.uuid(), number: z.string() }).nullable(),
    location: z.string().nullable(),
    title: z.string(),
    description: z.string().nullable(),
    category: z.enum(MAINTENANCE_CATEGORIES),
    priority: z.enum(MAINTENANCE_PRIORITIES),
    status: z.enum(MAINTENANCE_STATUSES),
    reportedBy: Person,
    assignee: Person.nullable(),
    blocksRoom: z.boolean(),
    createdAt: z.string(),
    startedAt: z.string().nullable(),
    resolvedAt: z.string().nullable(),
    resolvedBy: Person.nullable(),
    resolutionNote: z.string().nullable(),
    version: z.number().int(),
  })
  .openapi("MaintenanceTicket");

const TicketListSchema = z
  .object({
    staff: z.array(Person),
    tickets: z.array(TicketSchema),
    counts: z.object({
      open: z.number().int(),
      inProgress: z.number().int(),
      blockingRooms: z.number().int(),
    }),
  })
  .openapi("MaintenanceTickets");

const TicketResult = z.object({
  id: z.uuid(),
  number: z.string(),
  status: z.enum(MAINTENANCE_STATUSES),
  version: z.number(),
  touchUpTaskId: z.uuid().nullable().optional(),
});

/* ---------- errors ---------- */

const STATUS_FOR: Record<HkError["code"], 403 | 404 | 409 | 422> = {
  not_found: 404,
  invalid_request: 422,
  stale_version: 409,
  transition_refused: 409,
  checklist_incomplete: 422,
  open_task_exists: 409,
  not_your_task: 403,
  room_already_blocked: 409,
  room_occupied: 409,
  not_assignable: 422,
};

const run = async <T>(fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof HkError) {
      throw new ApiError(STATUS_FOR[err.code], err.code, err.message, err.details);
    }
    throw err;
  }
};

/* ---------- router ---------- */

export const housekeeping = new OpenAPIHono<AppEnv>();

const P = "/properties/:propertyId/housekeeping";
const standard = moduleGuard({
  read: "housekeeping:read",
  write: "housekeeping:write",
  feature: "housekeeping",
});
for (const path of [
  `${P}/tasks`,
  `${P}/history`,
  `${P}/tasks/:taskId`,
  `${P}/tasks/:taskId/assign`,
  `${P}/tasks/:taskId/start`,
  `${P}/tasks/:taskId/finish`,
  `${P}/tasks/:taskId/cancel`,
  `${P}/tasks/:taskId/items/:itemId`,
  `${P}/maintenance`,
  `${P}/maintenance/:ticketId/start`,
  `${P}/maintenance/:ticketId/resolve`,
  `${P}/maintenance/:ticketId/cancel`,
  `${P}/maintenance/:ticketId/assign`,
  `${P}/maintenance/:ticketId/block`,
]) {
  housekeeping.use(path, ...standard);
}
// Supervisor work: inspection, the stay-over run and checklist templates.
const supervisor = moduleGuard({
  read: "housekeeping:read",
  write: "housekeeping:inspect",
  feature: "housekeeping",
});
for (const path of [
  `${P}/tasks/:taskId/inspect`,
  `${P}/stay-over-tasks`,
  `${P}/checklists`,
  `${P}/checklists/:templateId`,
]) {
  housekeeping.use(path, ...supervisor);
}

const actorOf = (c: Context<AppEnv>): HkActor => {
  const t = c.get("tenant");
  return {
    tenantId: t.tenantId,
    userId: t.userId,
    canManage: t.permissions.includes("*") || t.permissions.includes("housekeeping:inspect"),
    language: c.get("user")?.locale === "bn" ? "bn" : "en",
  };
};

/** Queue push notifications for the housekeeper, in the change's transaction. */
const notify = async (
  tx: Tx,
  actor: HkActor,
  before: Parameters<typeof hkTaskPushTargets>[2],
  after: Parameters<typeof hkTaskPushTargets>[3],
) => enqueuePush(tx, actor.tenantId, await hkTaskPushTargets(tx, actor.userId, before, after));

const transition = (r: {
  after: { id: string; status: (typeof HK_TASK_STATUSES)[number]; version: number };
}) => ({
  id: r.after.id,
  status: r.after.status,
  version: r.after.version,
});

housekeeping.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/housekeeping/tasks",
    tags: ["Housekeeping"],
    summary:
      "Tasks tab: summary strip, guest-arriving banner, team now and open tasks in priority order",
    request: {
      params: PropertyParams,
      query: z.object({
        staffId: z.string().max(100).optional(),
        q: z.string().max(100).optional(),
      }),
    },
    responses: { 200: ok(BoardSchema), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const query = c.req.valid("query");
    return c.json(await c.var.tx((tx) => getTaskBoard(tx, propertyId, query)), 200);
  },
);

housekeeping.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/housekeeping/history",
    tags: ["Housekeeping"],
    summary: "Finished and cancelled tasks, newest first",
    request: {
      params: PropertyParams,
      query: z.object({
        from: IsoDate.optional(),
        to: IsoDate.optional(),
        staffId: z.string().max(100).optional(),
        q: z.string().max(100).optional(),
        page: z.coerce.number().int().min(1).optional(),
        pageSize: z.coerce.number().int().min(1).max(200).optional(),
      }),
    },
    responses: { 200: ok(HistorySchema), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const query = c.req.valid("query");
    return c.json(await c.var.tx((tx) => listTaskHistory(tx, propertyId, query)), 200);
  },
);

housekeeping.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/housekeeping/tasks/{taskId}",
    tags: ["Housekeeping"],
    summary: "One task with its checklist",
    request: { params: TaskParams },
    responses: { 200: ok(TaskDetailSchema), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, taskId } = c.req.valid("param");
    return c.json(await run(() => c.var.tx((tx) => getTaskDetail(tx, propertyId, taskId))), 200);
  },
);

housekeeping.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/housekeeping/tasks",
    tags: ["Housekeeping"],
    summary: "Add a task by hand (deep clean, touch-up, an extra clean)",
    request: {
      params: PropertyParams,
      ...body(
        z
          .object({
            roomId: z.uuid(),
            type: TaskType,
            assignedTo: z.string().max(100).nullish(),
            note: z.string().trim().max(500).nullish(),
          })
          .openapi("NewHousekeepingTask"),
      ),
    },
    responses: { 201: ok(TransitionResult, "Created"), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const input = c.req.valid("json");
    const actor = actorOf(c);
    if (input.assignedTo && input.assignedTo !== actor.userId && !actor.canManage) {
      throw new ApiError(
        403,
        "not_your_task",
        "Only a supervisor can assign tasks to someone else.",
      );
    }
    const task = await run(() =>
      c.var.tx(async (tx) => {
        const created = await createTask(tx, actor, {
          propertyId,
          roomId: input.roomId,
          type: input.type,
          source: "manual",
          assignedTo: input.assignedTo ?? null,
          note: input.note ?? null,
        });
        await notify(tx, actor, null, created);
        return created;
      }),
    );
    deliverPushSoon(actor.tenantId);
    c.set("audit", {
      action: "housekeeping.task_create",
      entity: "hk_task",
      entityId: task.id,
      after: task,
    });
    return c.json({ id: task.id, status: task.status, version: task.version }, 201);
  },
);

const taskAction = (
  action: "assign" | "start" | "finish" | "cancel" | "inspect",
  summary: string,
  schema: z.ZodType,
) =>
  createRoute({
    method: "post",
    path: `/properties/{propertyId}/housekeeping/tasks/{taskId}/${action}`,
    tags: ["Housekeeping"],
    summary,
    request: { params: TaskParams, ...body(schema) },
    responses: { 200: ok(TransitionResult), ...errorResponses },
  });

const AssignBody = z
  .object({ userId: z.string().max(100).nullable(), expectedVersion: ExpectedVersion })
  .openapi("AssignHousekeepingTask");
const VersionBody = z.object({ expectedVersion: ExpectedVersion }).openapi("TaskVersion");
const CancelBody = z
  .object({ reason: z.string().trim().max(300).nullish(), expectedVersion: ExpectedVersion })
  .openapi("CancelHousekeepingTask");
const InspectBody = z
  .object({
    result: z.enum(["pass", "fail"]),
    note: z.string().trim().max(500).nullish(),
    reopenItemIds: z.array(z.uuid()).max(50).optional(),
    expectedVersion: ExpectedVersion,
  })
  .openapi("InspectHousekeepingTask");

housekeeping.openapi(
  taskAction("assign", "Assign to a housekeeper (null to unassign)", AssignBody),
  async (c) => {
    const { propertyId, taskId } = c.req.valid("param");
    const input = c.req.valid("json") as z.infer<typeof AssignBody>;
    const actor = actorOf(c);
    const res = await run(() =>
      c.var.tx(async (tx) => {
        const r = await assignTask(tx, actor, { propertyId, taskId, ...input });
        await notify(tx, actor, r.before, r.after);
        return r;
      }),
    );
    deliverPushSoon(actor.tenantId);
    c.set("audit", {
      action: "housekeeping.task_assign",
      entity: "hk_task",
      entityId: taskId,
      before: { assignedTo: res.before.assignedTo },
      after: { assignedTo: res.after.assignedTo },
    });
    return c.json(transition(res), 200);
  },
);

housekeeping.openapi(
  taskAction("start", "Start cleaning (takes an unassigned task)", VersionBody),
  async (c) => {
    const { propertyId, taskId } = c.req.valid("param");
    const input = c.req.valid("json") as z.infer<typeof VersionBody>;
    const res = await run(() =>
      c.var.tx((tx) => startTask(tx, actorOf(c), { propertyId, taskId, ...input })),
    );
    c.set("audit", {
      action: "housekeeping.task_start",
      entity: "hk_task",
      entityId: taskId,
      after: { status: res.after.status },
    });
    return c.json(transition(res), 200);
  },
);

housekeeping.openapi(
  taskAction("finish", "Finish cleaning: every checklist item must be ticked", VersionBody),
  async (c) => {
    const { propertyId, taskId } = c.req.valid("param");
    const input = c.req.valid("json") as z.infer<typeof VersionBody>;
    const res = await run(() =>
      c.var.tx((tx) => finishTask(tx, actorOf(c), { propertyId, taskId, ...input })),
    );
    c.set("audit", {
      action: "housekeeping.task_finish",
      entity: "hk_task",
      entityId: taskId,
      after: { status: res.after.status },
    });
    return c.json(transition(res), 200);
  },
);

housekeeping.openapi(
  taskAction("cancel", "Cancel an open task (supervisor)", CancelBody),
  async (c) => {
    const { propertyId, taskId } = c.req.valid("param");
    const input = c.req.valid("json") as z.infer<typeof CancelBody>;
    const res = await run(() =>
      c.var.tx((tx) => cancelTask(tx, actorOf(c), { propertyId, taskId, ...input })),
    );
    c.set("audit", {
      action: "housekeeping.task_cancel",
      entity: "hk_task",
      entityId: taskId,
      before: { status: res.before.status },
      after: { status: res.after.status, reason: input.reason ?? null },
    });
    return c.json(transition(res), 200);
  },
);

housekeeping.openapi(
  taskAction(
    "inspect",
    "Inspect: pass makes the room Ready; fail sends it back to cleaning with a note",
    InspectBody,
  ),
  async (c) => {
    const { propertyId, taskId } = c.req.valid("param");
    const input = c.req.valid("json") as z.infer<typeof InspectBody>;
    const actor = actorOf(c);
    const res = await run(() =>
      c.var.tx(async (tx) => {
        const r = await inspectTask(tx, actor, { propertyId, taskId, ...input });
        await notify(tx, actor, r.before, r.after);
        return r;
      }),
    );
    deliverPushSoon(actor.tenantId);
    c.set("audit", {
      action: `housekeeping.inspection_${input.result}`,
      entity: "hk_task",
      entityId: taskId,
      after: { status: res.after.status, note: input.note ?? null },
    });
    return c.json(transition(res), 200);
  },
);

housekeeping.openapi(
  createRoute({
    method: "patch",
    path: "/properties/{propertyId}/housekeeping/tasks/{taskId}/items/{itemId}",
    tags: ["Housekeeping"],
    summary: "Tick or untick a checklist item while cleaning",
    request: {
      params: ItemParams,
      ...body(z.object({ done: z.boolean() }).openapi("ChecklistTick")),
    },
    responses: {
      200: ok(z.object({ id: z.uuid(), done: z.boolean(), version: z.number() })),
      ...errorResponses,
    },
  }),
  async (c) => {
    const { propertyId, taskId, itemId } = c.req.valid("param");
    const { done } = c.req.valid("json");
    const res = await run(() =>
      c.var.tx((tx) => setTaskItem(tx, actorOf(c), { propertyId, taskId, itemId, done })),
    );
    c.set("audit", {
      action: "housekeeping.checklist_tick",
      entity: "hk_task_item",
      entityId: itemId,
      after: { taskId, done },
    });
    return c.json({ id: res.item.id, done: res.item.done, version: res.version }, 200);
  },
);

housekeeping.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/housekeeping/stay-over-tasks",
    tags: ["Housekeeping"],
    summary: "Create stay-over tasks for in-house guests (the night audit seam; safe to repeat)",
    request: {
      params: PropertyParams,
      ...body(z.object({ businessDate: IsoDate.optional() }).openapi("StayOverRun")),
    },
    responses: {
      200: ok(
        z.object({ businessDate: IsoDate, created: z.array(z.uuid()), skipped: z.number().int() }),
      ),
      ...errorResponses,
    },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const input = c.req.valid("json");
    const res = await run(() =>
      c.var.tx((tx) => createStayOverTasks(tx, actorOf(c), { propertyId, ...input })),
    );
    c.set("audit", { action: "housekeeping.stay_over_run", entity: "hk_task", after: res });
    return c.json(res, 200);
  },
);

/* ---------- checklists ---------- */

housekeeping.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/housekeeping/checklists",
    tags: ["Housekeeping"],
    summary: "Checklist templates per task type (defaults are created on first use)",
    request: { params: PropertyParams },
    responses: { 200: ok(z.array(TemplateSchema)), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const actor = actorOf(c);
    const list = await c.var.tx(async (tx) => {
      await ensureChecklistTemplates(tx, actor, propertyId, actor.language);
      return listChecklistTemplates(tx, propertyId);
    });
    return c.json(list, 200);
  },
);

housekeeping.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/housekeeping/checklists",
    tags: ["Housekeeping"],
    summary: "Add a checklist for one room type",
    request: {
      params: PropertyParams,
      ...body(
        z
          .object({
            taskType: TaskType,
            roomTypeId: z.uuid().nullish(),
            name: z.string().trim().min(1).max(100),
            items: z.array(ChecklistItem).min(1).max(50),
          })
          .openapi("NewChecklistTemplate"),
      ),
    },
    responses: { 201: ok(z.object({ id: z.uuid() }), "Created"), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const input = c.req.valid("json");
    const row = await run(() =>
      c.var.tx((tx) => createChecklistTemplate(tx, actorOf(c), { propertyId, ...input })),
    );
    c.set("audit", {
      action: "housekeeping.checklist_create",
      entity: "checklist_template",
      entityId: row.id,
      after: row,
    });
    return c.json({ id: row.id }, 201);
  },
);

housekeeping.openapi(
  createRoute({
    method: "patch",
    path: "/properties/{propertyId}/housekeeping/checklists/{templateId}",
    tags: ["Housekeeping"],
    summary: "Rename, reorder or edit a checklist; new tasks copy it, open ones keep theirs",
    request: {
      params: TemplateParams,
      ...body(
        z
          .object({
            name: z.string().trim().min(1).max(100).optional(),
            items: z.array(ChecklistItem).min(1).max(50).optional(),
            isActive: z.boolean().optional(),
            expectedVersion: ExpectedVersion,
          })
          .openapi("ChecklistTemplateUpdate"),
      ),
    },
    responses: { 200: ok(z.object({ id: z.uuid(), version: z.number() })), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, templateId } = c.req.valid("param");
    const input = c.req.valid("json");
    const res = await run(() =>
      c.var.tx((tx) => updateChecklistTemplate(tx, { propertyId, templateId, ...input })),
    );
    c.set("audit", {
      action: "housekeeping.checklist_update",
      entity: "checklist_template",
      entityId: templateId,
      before: res.before,
      after: res.after,
    });
    return c.json({ id: res.after.id, version: res.after.version }, 200);
  },
);

housekeeping.openapi(
  createRoute({
    method: "delete",
    path: "/properties/{propertyId}/housekeeping/checklists/{templateId}",
    tags: ["Housekeeping"],
    summary: "Remove a room-type checklist (the main one per task type stays)",
    request: { params: TemplateParams },
    responses: { 200: ok(z.object({ id: z.uuid(), deleted: z.literal(true) })), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, templateId } = c.req.valid("param");
    const before = await run(() =>
      c.var.tx((tx) => deleteChecklistTemplate(tx, propertyId, templateId)),
    );
    c.set("audit", {
      action: "housekeeping.checklist_delete",
      entity: "checklist_template",
      entityId: templateId,
      before,
    });
    return c.json({ id: templateId, deleted: true as const }, 200);
  },
);

/* ---------- maintenance ---------- */

housekeeping.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/housekeeping/maintenance",
    tags: ["Housekeeping"],
    summary: "Maintenance tickets: open work first, by urgency",
    request: {
      params: PropertyParams,
      query: z.object({
        status: z.enum(["open", "closed", "all"]).optional(),
        q: z.string().max(100).optional(),
      }),
    },
    responses: { 200: ok(TicketListSchema), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const query = c.req.valid("query");
    return c.json(await c.var.tx((tx) => listTickets(tx, propertyId, query)), 200);
  },
);

housekeeping.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/housekeeping/maintenance",
    tags: ["Housekeeping"],
    summary: "Log a maintenance problem; blocking the room puts it out of order until resolved",
    request: {
      params: PropertyParams,
      ...body(
        z
          .object({
            roomId: z.uuid().nullish(),
            location: z.string().trim().max(100).nullish(),
            title: z.string().trim().min(1).max(200),
            description: z.string().trim().max(2000).nullish(),
            category: z.enum(MAINTENANCE_CATEGORIES),
            priority: z.enum(MAINTENANCE_PRIORITIES),
            assignedTo: z.string().max(100).nullish(),
            blockRoom: z.boolean().optional(),
          })
          .openapi("NewMaintenanceTicket"),
      ),
    },
    responses: { 201: ok(TicketResult, "Created"), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const input = c.req.valid("json");
    const row = await run(() =>
      c.var.tx((tx) => createTicket(tx, actorOf(c), { propertyId, ...input })),
    );
    c.set("audit", {
      action: "maintenance.ticket_create",
      entity: "maintenance_ticket",
      entityId: row.id,
      after: row,
    });
    return c.json(
      { id: row.id, number: row.number, status: row.status, version: row.version },
      201,
    );
  },
);

const TicketActionBody = z
  .object({ note: z.string().trim().max(1000).nullish(), expectedVersion: ExpectedVersion })
  .openapi("MaintenanceTicketAction");

for (const action of ["start", "resolve", "cancel"] as const) {
  housekeeping.openapi(
    createRoute({
      method: "post",
      path: `/properties/{propertyId}/housekeeping/maintenance/{ticketId}/${action}`,
      tags: ["Housekeeping"],
      summary:
        action === "start"
          ? "Start work on a ticket"
          : action === "resolve"
            ? "Resolve: ends the room block; the room gets a touch-up cleaning and inspection"
            : "Cancel a ticket: ends the room block",
      request: { params: TicketParams, ...body(TicketActionBody) },
      responses: { 200: ok(TicketResult), ...errorResponses },
    }),
    async (c) => {
      const { propertyId, ticketId } = c.req.valid("param");
      const input = c.req.valid("json");
      const res = await run(() =>
        c.var.tx((tx) => changeTicket(tx, actorOf(c), { propertyId, ticketId, action, ...input })),
      );
      c.set("audit", {
        action: `maintenance.ticket_${action}`,
        entity: "maintenance_ticket",
        entityId: ticketId,
        before: { status: res.before.status },
        after: {
          status: res.after.status,
          note: input.note ?? null,
          touchUpTaskId: res.touchUpTaskId,
        },
      });
      return c.json(
        {
          id: res.after.id,
          number: res.after.number,
          status: res.after.status,
          version: res.after.version,
          touchUpTaskId: res.touchUpTaskId,
        },
        200,
      );
    },
  );
}

housekeeping.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/housekeeping/maintenance/{ticketId}/assign",
    tags: ["Housekeeping"],
    summary: "Assign a ticket to maintenance staff (null to unassign)",
    request: {
      params: TicketParams,
      ...body(
        z
          .object({ userId: z.string().max(100).nullable(), expectedVersion: ExpectedVersion })
          .openapi("AssignMaintenanceTicket"),
      ),
    },
    responses: { 200: ok(TicketResult), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, ticketId } = c.req.valid("param");
    const input = c.req.valid("json");
    const res = await run(() =>
      c.var.tx((tx) => assignTicket(tx, actorOf(c), { propertyId, ticketId, ...input })),
    );
    c.set("audit", {
      action: "maintenance.ticket_assign",
      entity: "maintenance_ticket",
      entityId: ticketId,
      before: { assignedTo: res.before.assignedTo },
      after: { assignedTo: res.after.assignedTo },
    });
    return c.json(
      {
        id: res.after.id,
        number: res.after.number,
        status: res.after.status,
        version: res.after.version,
      },
      200,
    );
  },
);

housekeeping.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/housekeeping/maintenance/{ticketId}/block",
    tags: ["Housekeeping"],
    summary: "Put the ticket's room out of order until the ticket closes",
    request: { params: TicketParams },
    responses: { 200: ok(TicketResult), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, ticketId } = c.req.valid("param");
    const res = await run(() =>
      c.var.tx((tx) => blockTicketRoom(tx, actorOf(c), { propertyId, ticketId })),
    );
    c.set("audit", {
      action: "maintenance.ticket_block_room",
      entity: "maintenance_ticket",
      entityId: ticketId,
      after: { roomBlockId: res.after.roomBlockId },
    });
    return c.json(
      {
        id: res.after.id,
        number: res.after.number,
        status: res.after.status,
        version: res.after.version,
      },
      200,
    );
  },
);
