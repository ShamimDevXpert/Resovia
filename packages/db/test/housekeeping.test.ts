import { randomUUID } from "node:crypto";
import { addDays, diffDays, todayIn } from "@resovia/core/rates";
import { and, eq, isNull } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../src/client";
import {
  assignTask,
  blockTicketRoom,
  cancelTask,
  changeTicket,
  createCheckoutTask,
  createChecklistTemplate,
  createStayOverTasks,
  createTask,
  createTicket,
  deleteChecklistTemplate,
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
  type HkActor,
} from "../src/housekeeping/index";
import * as s from "../src/schema/index";
import { withTenant } from "../src/with-tenant";
import { TEST_APP_URL, TEST_OWNER_URL } from "./env";

const app = createDb(TEST_APP_URL);
const owner = createDb(TEST_OWNER_URL);

const T = randomUUID();
const OTHER = randomUUID();
const MITU = `mitu-${T}`;
const RAKIB = `rakib-${T}`;
const MANAGER = `manager-${T}`;
const FIXER = `fixer-${T}`;
const TODAY = todayIn("Asia/Dhaka");
const D = (n: number) => addDays(TODAY, n);
let propertyId = "";
let deluxe = "";
let guestId = "";
const roomIds: Record<string, string> = {};

const sup: HkActor = { tenantId: T, userId: MANAGER, canManage: true };
const mitu: HkActor = { tenantId: T, userId: MITU, canManage: false };
const rakib: HkActor = { tenantId: T, userId: RAKIB, canManage: false };

const inTenant = <R>(fn: Parameters<typeof withTenant<R>>[1], tenantId = T) =>
  withTenant({ tenantId, userId: MANAGER, propertyId }, fn, app.db);

const expectCode = async (promise: Promise<unknown>, code: string) => {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(HkError);
  expect((err as HkError).code).toBe(code);
};

const room = async (number: string) =>
  (await inTenant((tx) => tx.select().from(s.rooms).where(eq(s.rooms.id, roomIds[number]!))))[0]!;

let bookingSeq = 0;
/** A stay inserted directly, with the room assigned. */
const stay = async (number: string, checkIn: string, checkOut: string, status: string) => {
  bookingSeq += 1;
  const [b] = await owner.db
    .insert(s.bookings)
    .values({
      tenantId: T,
      propertyId,
      code: `BK-${String(9000 + bookingSeq)}`,
      guestId,
      source: "phone",
      status: status as "confirmed",
      checkIn,
      checkOut,
      createdBy: MANAGER,
    })
    .returning();
  await owner.db.insert(s.bookingRooms).values({
    tenantId: T,
    propertyId,
    bookingId: b!.id,
    roomTypeId: deluxe,
    roomId: roomIds[number]!,
    checkIn,
    checkOut,
    nightlyRates: Array.from({ length: diffDays(checkIn, checkOut) }, () => 500_000),
    holdsInventory: status !== "checked_out" && status !== "cancelled",
  });
  return b!;
};

beforeAll(async () => {
  const db = owner.db;
  await db.insert(s.plans).values({ code: "ultra", name: "Ultra" }).onConflictDoNothing();
  for (const id of [T, OTHER])
    await db.insert(s.tenants).values({ id, name: "HK", slug: `hk-${id}` });
  const [p] = await db
    .insert(s.properties)
    .values({ tenantId: T, type: "hotel", name: "Lake View", slug: "main" })
    .returning();
  propertyId = p!.id;
  const [type] = await db
    .insert(s.roomTypes)
    .values({ tenantId: T, propertyId, code: "DLX", name: "Deluxe", baseRatePaisa: 500_000 })
    .returning();
  deluxe = type!.id;
  for (const number of ["101", "102", "103", "104", "105", "106", "107", "108"]) {
    const [r] = await db
      .insert(s.rooms)
      .values({ tenantId: T, propertyId, roomTypeId: deluxe, number, floor: 1 })
      .returning();
    roomIds[number] = r!.id;
  }
  const [g] = await db
    .insert(s.guests)
    .values({ tenantId: T, fullName: "Nusrat Jahan", phone: "+8801711000001" })
    .returning();
  guestId = g!.id;
  const roleIds = new Map(
    (await db.select().from(s.roles).where(isNull(s.roles.tenantId))).map((r) => [r.key, r.id]),
  );
  for (const [id, role, name] of [
    [MITU, "housekeeping", "Mitu Islam"],
    [RAKIB, "housekeeping", "Rakib Hossain"],
    [MANAGER, "manager", "Farhana Manager"],
    [FIXER, "maintenance", "Habib Rahman"],
  ] as const) {
    await db.insert(s.user).values({ id, name, email: `${id}@t.test` });
    await db.insert(s.memberships).values({ tenantId: T, userId: id, roleId: roleIds.get(role)! });
  }
});

afterAll(async () => {
  await owner.db.delete(s.tenants).where(eq(s.tenants.id, T));
  await owner.db.delete(s.tenants).where(eq(s.tenants.id, OTHER));
  await app.close();
  await owner.close();
});

describe("checkout task", () => {
  let taskId = "";
  it("creates a checkout task with the default 8-item checklist, once", async () => {
    await owner.db
      .update(s.rooms)
      .set({ status: "vacant_dirty", housekeepingStatus: "dirty" })
      .where(eq(s.rooms.id, roomIds["101"]!));
    const b = await stay("101", D(-2), TODAY, "checked_out");
    const task = await inTenant((tx) =>
      createCheckoutTask(tx, sup, { propertyId, roomId: roomIds["101"]!, bookingId: b.id }),
    );
    taskId = task.id;
    expect(task).toMatchObject({ taskType: "checkout", status: "pending", source: "checkout" });
    const again = await inTenant((tx) =>
      createCheckoutTask(tx, sup, { propertyId, roomId: roomIds["101"]!, bookingId: b.id }),
    );
    expect(again.id).toBe(task.id);
    const detail = await inTenant((tx) => getTaskDetail(tx, propertyId, task.id));
    expect(detail.items).toHaveLength(8);
    expect(detail.checklist).toEqual({ done: 0, total: 8 });
  });

  it("refuses a second open task for the same room", async () => {
    await expectCode(
      inTenant((tx) =>
        createTask(tx, sup, {
          propertyId,
          roomId: roomIds["101"]!,
          type: "deep_clean",
          source: "manual",
        }),
      ),
      "open_task_exists",
    );
  });

  it("lets a housekeeper take an unassigned task but not hand it to someone else", async () => {
    await expectCode(
      inTenant((tx) => assignTask(tx, mitu, { propertyId, taskId, userId: RAKIB })),
      "not_your_task",
    );
    const { after } = await inTenant((tx) =>
      assignTask(tx, mitu, { propertyId, taskId, userId: MITU }),
    );
    expect(after).toMatchObject({ status: "assigned", assignedTo: MITU });
    await expectCode(
      inTenant((tx) => startTask(tx, rakib, { propertyId, taskId })),
      "not_your_task",
    );
  });

  it("refuses people who are not housekeeping staff", async () => {
    await expectCode(
      inTenant((tx) => assignTask(tx, sup, { propertyId, taskId, userId: "stranger" })),
      "not_assignable",
    );
  });

  it("cleans: start, tick the list, finish to awaiting inspection", async () => {
    await expectCode(
      inTenant((tx) => finishTask(tx, mitu, { propertyId, taskId })),
      "transition_refused",
    );
    await inTenant((tx) => startTask(tx, mitu, { propertyId, taskId }));
    expect((await room("101")).housekeepingStatus).toBe("in_progress");
    const detail = await inTenant((tx) => getTaskDetail(tx, propertyId, taskId));
    for (const item of detail.items.slice(0, 7)) {
      await inTenant((tx) =>
        setTaskItem(tx, mitu, { propertyId, taskId, itemId: item.id, done: true }),
      );
    }
    await expectCode(
      inTenant((tx) => finishTask(tx, mitu, { propertyId, taskId })),
      "checklist_incomplete",
    );
    await inTenant((tx) =>
      setTaskItem(tx, mitu, { propertyId, taskId, itemId: detail.items[7]!.id, done: true }),
    );
    const { after } = await inTenant((tx) => finishTask(tx, mitu, { propertyId, taskId }));
    expect(after.status).toBe("awaiting_inspection");
    const r = await room("101");
    expect(r).toMatchObject({ status: "vacant_dirty", housekeepingStatus: "clean" });
  });

  it("fails inspection back to cleaning with a note and reopened items", async () => {
    const detail = await inTenant((tx) => getTaskDetail(tx, propertyId, taskId));
    await expectCode(
      inTenant((tx) => inspectTask(tx, sup, { propertyId, taskId, result: "fail" })),
      "invalid_request",
    );
    const { after } = await inTenant((tx) =>
      inspectTask(tx, sup, {
        propertyId,
        taskId,
        result: "fail",
        note: "Hair in the shower",
        reopenItemIds: [detail.items[1]!.id],
      }),
    );
    expect(after).toMatchObject({
      status: "cleaning",
      inspectionNote: "Hair in the shower",
      failCount: 1,
    });
    const again = await inTenant((tx) => getTaskDetail(tx, propertyId, taskId));
    expect(again.checklist).toEqual({ done: 7, total: 8 });
    expect((await room("101")).status).toBe("vacant_dirty");
  });

  it("passes inspection and makes the room Ready", async () => {
    const detail = await inTenant((tx) => getTaskDetail(tx, propertyId, taskId));
    await inTenant((tx) =>
      setTaskItem(tx, mitu, { propertyId, taskId, itemId: detail.items[1]!.id, done: true }),
    );
    await inTenant((tx) => finishTask(tx, mitu, { propertyId, taskId }));
    const { after } = await inTenant((tx) =>
      inspectTask(tx, sup, { propertyId, taskId, result: "pass" }),
    );
    expect(after).toMatchObject({ status: "ready", inspectedBy: MANAGER });
    expect(await room("101")).toMatchObject({
      status: "vacant_clean",
      housekeepingStatus: "inspected",
    });
    const history = await inTenant((tx) => listTaskHistory(tx, propertyId));
    expect(history.items.map((t) => t.id)).toContain(taskId);
    expect(history.items.find((t) => t.id === taskId)?.inspector?.name).toBe("Farhana Manager");
  });

  it("publishes every change on the live feed", async () => {
    const events = await inTenant((tx) =>
      tx
        .select()
        .from(s.propertyEvents)
        .where(
          and(
            eq(s.propertyEvents.entityId, taskId),
            eq(s.propertyEvents.topic, "housekeeping.task_changed"),
          ),
        ),
    );
    expect(events.length).toBeGreaterThanOrEqual(12);
  });
});

describe("board", () => {
  it("puts guest-arriving rooms first, fills the banner, the strip and Team now", async () => {
    // 104: dirty with an arrival today; 102: dirty, no arrival; 103: clean with an arrival.
    for (const n of ["102", "104"]) {
      await owner.db
        .update(s.rooms)
        .set({ status: "vacant_dirty", housekeepingStatus: "dirty" })
        .where(eq(s.rooms.id, roomIds[n]!));
    }
    await stay("104", TODAY, D(2), "confirmed");
    await stay("103", TODAY, D(1), "confirmed");
    const t102 = await inTenant((tx) =>
      createTask(tx, sup, {
        propertyId,
        roomId: roomIds["102"]!,
        type: "checkout",
        source: "manual",
        assignedTo: RAKIB,
      }),
    );
    const t104 = await inTenant((tx) =>
      createTask(tx, sup, {
        propertyId,
        roomId: roomIds["104"]!,
        type: "checkout",
        source: "manual",
        assignedTo: RAKIB,
      }),
    );
    await inTenant((tx) => startTask(tx, rakib, { propertyId, taskId: t102.id }));

    const board = await inTenant((tx) => getTaskBoard(tx, propertyId));
    expect(board.arrivingNotReady).toEqual(["104"]);
    const open = board.tasks.filter((t) => t.status !== "ready");
    expect(open[0]!.roomNumber).toBe("104");
    expect(open[0]!.guestArriving).toBe(true);
    expect(board.summary).toMatchObject({ pending: 1, cleaning: 1, awaitingInspection: 0 });
    expect(board.summary.readyRooms).toBeGreaterThanOrEqual(1);
    const rakibRow = board.team.find((m) => m.id === RAKIB);
    expect(rakibRow?.state).toEqual({ kind: "cleaning", roomNumber: "102", done: 0, total: 8 });
    expect(board.team.find((m) => m.id === MITU)?.state).toEqual({ kind: "free" });
    expect(board.staff.map((p) => p.name)).toEqual(["Mitu Islam", "Rakib Hossain"]);

    const filtered = await inTenant((tx) => getTaskBoard(tx, propertyId, { q: "104" }));
    expect(filtered.tasks.map((t) => t.id)).toEqual([t104.id]);
    const byStaff = await inTenant((tx) => getTaskBoard(tx, propertyId, { staffId: MITU }));
    expect(byStaff.tasks.filter((t) => t.status !== "ready")).toHaveLength(0);
  });

  it("only a supervisor cancels", async () => {
    const board = await inTenant((tx) => getTaskBoard(tx, propertyId, { q: "104" }));
    const taskId = board.tasks[0]!.id;
    await expectCode(
      inTenant((tx) => cancelTask(tx, rakib, { propertyId, taskId })),
      "not_your_task",
    );
    const { after } = await inTenant((tx) =>
      cancelTask(tx, sup, { propertyId, taskId, reason: "Guest moved" }),
    );
    expect(after.status).toBe("cancelled");
  });
});

describe("stay-over tasks (night audit seam)", () => {
  it("creates one per in-house stay staying tonight, skips arrival and departure days, and re-runs safely", async () => {
    await owner.db
      .update(s.rooms)
      .set({ status: "occupied" })
      .where(eq(s.rooms.id, roomIds["105"]!));
    await owner.db
      .update(s.rooms)
      .set({ status: "occupied" })
      .where(eq(s.rooms.id, roomIds["106"]!));
    await owner.db
      .update(s.rooms)
      .set({ status: "occupied" })
      .where(eq(s.rooms.id, roomIds["107"]!));
    await stay("105", D(-1), D(2), "checked_in"); // staying tonight → task
    await stay("106", TODAY, D(2), "checked_in"); // arrived today → none
    await stay("107", D(-2), TODAY, "checked_in"); // leaving today → none
    const first = await inTenant((tx) => createStayOverTasks(tx, sup, { propertyId }));
    expect(first.created).toHaveLength(1);
    const again = await inTenant((tx) => createStayOverTasks(tx, sup, { propertyId }));
    expect(again).toMatchObject({ created: [], skipped: 1 });
    const task = await inTenant((tx) => getTaskDetail(tx, propertyId, first.created[0]!));
    expect(task).toMatchObject({ roomNumber: "105", type: "stay_over", source: "night_audit" });
    expect(task.items).toHaveLength(5);
  });

  it("finishes a stay-over straight to ready and leaves the room occupied", async () => {
    const board = await inTenant((tx) => getTaskBoard(tx, propertyId, { q: "105" }));
    const t = board.tasks[0]!;
    await inTenant((tx) => startTask(tx, mitu, { propertyId, taskId: t.id }));
    const detail = await inTenant((tx) => getTaskDetail(tx, propertyId, t.id));
    for (const item of detail.items) {
      await inTenant((tx) =>
        setTaskItem(tx, mitu, { propertyId, taskId: t.id, itemId: item.id, done: true }),
      );
    }
    const { after } = await inTenant((tx) => finishTask(tx, mitu, { propertyId, taskId: t.id }));
    expect(after.status).toBe("ready");
    expect((await room("105")).status).toBe("occupied");
  });

  it("checkout replaces an open stay-over task", async () => {
    const b = await stay("108", D(-2), D(1), "checked_in");
    await owner.db
      .update(s.rooms)
      .set({ status: "occupied" })
      .where(eq(s.rooms.id, roomIds["108"]!));
    const run = await inTenant((tx) => createStayOverTasks(tx, sup, { propertyId }));
    expect(run.created).toHaveLength(1);
    const task = await inTenant((tx) =>
      createCheckoutTask(tx, sup, { propertyId, roomId: roomIds["108"]!, bookingId: b.id }),
    );
    expect(task.taskType).toBe("checkout");
    const old = await inTenant((tx) => getTaskDetail(tx, propertyId, run.created[0]!));
    expect(old.status).toBe("cancelled");
  });
});

describe("checklist templates", () => {
  it("lists the defaults, edits one, adds and removes a room-type override", async () => {
    const list = await inTenant((tx) => listChecklistTemplates(tx, propertyId));
    expect(list.map((t) => t.taskType).sort()).toEqual(
      ["checkout", "deep_clean", "stay_over", "touch_up"].sort(),
    );
    const checkout = list.find((t) => t.taskType === "checkout")!;
    await expectCode(
      inTenant((tx) =>
        updateChecklistTemplate(tx, {
          propertyId,
          templateId: checkout.id,
          items: [{ label: "  " }],
        }),
      ),
      "invalid_request",
    );
    const { after } = await inTenant((tx) =>
      updateChecklistTemplate(tx, {
        propertyId,
        templateId: checkout.id,
        expectedVersion: checkout.version,
        items: [...checkout.items, { label: "Leave a welcome card" }],
      }),
    );
    expect(after.items).toHaveLength(9);
    await expectCode(
      inTenant((tx) =>
        updateChecklistTemplate(tx, {
          propertyId,
          templateId: checkout.id,
          expectedVersion: 1,
          name: "x",
        }),
      ),
      "stale_version",
    );
    const suite = await inTenant((tx) =>
      createChecklistTemplate(tx, sup, {
        propertyId,
        taskType: "checkout",
        roomTypeId: deluxe,
        name: "Deluxe check-out",
        items: [{ label: "Fold the bathrobe" }],
      }),
    );
    // New deluxe tasks copy the room type's own list.
    await owner.db
      .update(s.rooms)
      .set({ status: "vacant_dirty" })
      .where(eq(s.rooms.id, roomIds["103"]!));
    const t = await inTenant((tx) =>
      createTask(tx, sup, {
        propertyId,
        roomId: roomIds["103"]!,
        type: "checkout",
        source: "manual",
      }),
    );
    expect(
      (await inTenant((tx) => getTaskDetail(tx, propertyId, t.id))).items.map((i) => i.label),
    ).toEqual(["Fold the bathrobe"]);
    await expectCode(
      inTenant((tx) => deleteChecklistTemplate(tx, propertyId, checkout.id)),
      "invalid_request",
    );
    await inTenant((tx) => deleteChecklistTemplate(tx, propertyId, suite.id));
  });
});

describe("maintenance", () => {
  it("numbers tickets, blocks the room out of order, and refuses a second block", async () => {
    const ticket = await inTenant((tx) =>
      createTicket(tx, sup, {
        propertyId,
        roomId: roomIds["106"]!,
        title: "AC leaking",
        category: "ac",
        priority: "high",
        blockRoom: false,
      }),
    );
    expect(ticket.number).toBe("MT-0001");
    // 106 is occupied: it cannot be blocked.
    await expectCode(
      inTenant((tx) => blockTicketRoom(tx, sup, { propertyId, ticketId: ticket.id })),
      "room_occupied",
    );
    const blocking = await inTenant((tx) =>
      createTicket(tx, sup, {
        propertyId,
        roomId: roomIds["104"]!,
        title: "Shower broken",
        category: "plumbing",
        priority: "urgent",
        assignedTo: FIXER,
        blockRoom: true,
      }),
    );
    expect(blocking.number).toBe("MT-0002");
    expect(blocking.roomBlockId).not.toBeNull();
    expect((await room("104")).status).toBe("out_of_order");
    await expectCode(
      inTenant((tx) =>
        createTicket(tx, sup, {
          propertyId,
          roomId: roomIds["104"]!,
          title: "Lamp",
          category: "electrical",
          priority: "low",
          blockRoom: true,
        }),
      ),
      "room_already_blocked",
    );
    await expectCode(
      inTenant((tx) =>
        createTicket(tx, sup, { propertyId, title: "Lift", category: "other", priority: "low" }),
      ),
      "invalid_request",
    );
    const lobby = await inTenant((tx) =>
      createTicket(tx, sup, {
        propertyId,
        location: "Lobby",
        title: "Lift noise",
        category: "other",
        priority: "low",
      }),
    );
    expect(lobby.roomId).toBeNull();

    const list = await inTenant((tx) => listTickets(tx, propertyId));
    expect(list.tickets.map((t) => t.number)).toEqual(["MT-0002", "MT-0001", "MT-0003"]);
    expect(list.counts).toMatchObject({ open: 3, blockingRooms: 1 });
    expect(list.staff.map((p) => p.name)).toEqual(["Habib Rahman"]);
  });

  it("resolving ends the block, the room needs cleaning, and a touch-up task appears", async () => {
    const list = await inTenant((tx) => listTickets(tx, propertyId));
    const t = list.tickets.find((x) => x.number === "MT-0002")!;
    await inTenant((tx) => changeTicket(tx, sup, { propertyId, ticketId: t.id, action: "start" }));
    await expectCode(
      inTenant((tx) => changeTicket(tx, sup, { propertyId, ticketId: t.id, action: "resolve" })),
      "invalid_request",
    );
    const res = await inTenant((tx) =>
      changeTicket(tx, sup, {
        propertyId,
        ticketId: t.id,
        action: "resolve",
        note: "Replaced the mixer",
      }),
    );
    expect(res.after.status).toBe("resolved");
    // The block started today, so it is removed rather than ended.
    const blocks = await inTenant((tx) =>
      tx.select().from(s.roomBlocks).where(eq(s.roomBlocks.roomId, roomIds["104"]!)),
    );
    expect(blocks).toHaveLength(0);
    expect((await room("104")).status).toBe("vacant_dirty");
    expect(res.touchUpTaskId).not.toBeNull();
    const task = await inTenant((tx) => getTaskDetail(tx, propertyId, res.touchUpTaskId!));
    expect(task).toMatchObject({ type: "touch_up", source: "maintenance", status: "pending" });
    await expectCode(
      inTenant((tx) => changeTicket(tx, sup, { propertyId, ticketId: t.id, action: "cancel" })),
      "transition_refused",
    );
  });

  it("ends a block that started earlier on the resolve date", async () => {
    const [block] = await owner.db
      .insert(s.roomBlocks)
      .values({
        tenantId: T,
        propertyId,
        roomId: roomIds["107"]!,
        startDate: D(-3),
        reason: "maintenance",
      })
      .returning();
    const [ticket] = await owner.db
      .insert(s.maintenanceTickets)
      .values({
        tenantId: T,
        propertyId,
        number: "MT-9001",
        roomId: roomIds["107"]!,
        title: "Old block",
        reportedBy: MANAGER,
        roomBlockId: block!.id,
      })
      .returning();
    await inTenant((tx) =>
      changeTicket(tx, sup, { propertyId, ticketId: ticket!.id, action: "cancel" }),
    );
    const [after] = await owner.db
      .select()
      .from(s.roomBlocks)
      .where(eq(s.roomBlocks.id, block!.id));
    expect(after!.endDate).toBe(TODAY);
  });
});

describe("tenant isolation", () => {
  it("hides tasks, items, templates and tickets from another tenant", async () => {
    const counts = await withTenant(
      { tenantId: OTHER },
      async (tx) => ({
        tasks: (await tx.select().from(s.hkTasks)).length,
        items: (await tx.select().from(s.hkTaskItems)).length,
        templates: (await tx.select().from(s.checklistTemplates)).length,
        tickets: (await tx.select().from(s.maintenanceTickets)).length,
      }),
      app.db,
    );
    expect(counts).toEqual({ tasks: 0, items: 0, templates: 0, tickets: 0 });
  });

  it("refuses writing a row for another tenant", async () => {
    await expect(
      withTenant(
        { tenantId: OTHER },
        (tx) =>
          tx.insert(s.hkTasks).values({
            tenantId: T,
            propertyId,
            roomId: roomIds["101"]!,
            taskType: "checkout",
            source: "manual",
            businessDate: TODAY,
            dueAt: new Date(),
          }),
        app.db,
      ),
    ).rejects.toThrow();
  });

  it("cannot delete a task as the app role", async () => {
    await expect(inTenant((tx) => tx.delete(s.hkTasks))).rejects.toThrow();
  });
});
