import { beforeAll, describe, expect, it } from "vitest";
import { call, signUp, unique, type Session } from "./helpers";

type Member = Session & { email: string };
let owner: Member;
let housekeeper: Member;
let fixer: Member;
let desk: Member;
let base = "";
let deluxe = "";
const roomIds: Record<string, string> = {};

const as = (who: Member, method: string, path: string, body?: unknown) =>
  call(`${base}${path}`, {
    method,
    cookie: who.cookie,
    body,
    headers: { "x-tenant-id": owner.tenantId },
  });

const join = async (role: string): Promise<Member> => {
  const email = `${unique(role)}@example.test`;
  const created = await call("/invites", {
    method: "POST",
    cookie: owner.cookie,
    body: { name: `${role} person`, email, role },
  });
  expect(created.status).toBe(201);
  const token = String(created.json.inviteUrl).split("/").at(-1)!;
  const member = await signUp({ email });
  const accepted = await call(`/invites/${token}/accept`, {
    method: "POST",
    cookie: member.cookie,
  });
  expect(accepted.status).toBe(200);
  return member;
};

beforeAll(async () => {
  owner = await signUp({ businessName: "Housekeeping Test Hotel" });
  base = `/properties/${owner.propertyId}`;
  const type = await as(owner, "POST", "/room-types", {
    code: "DLX",
    name: "Deluxe",
    baseRatePaisa: 500_000,
  });
  deluxe = type.json.id;
  for (const number of ["201", "202", "203"]) {
    const room = await as(owner, "POST", "/rooms", { roomTypeId: deluxe, number, floor: 2 });
    roomIds[number] = room.json.id;
  }
  housekeeper = await join("housekeeping");
  fixer = await join("maintenance");
  desk = await join("front_desk");
});

describe("housekeeping API", () => {
  let taskId = "";

  it("needs a session and housekeeping access; front desk can read", async () => {
    expect((await call(`${base}/housekeeping/tasks`)).status).toBe(401);
    expect((await as(desk, "GET", "/housekeeping/tasks")).status).toBe(200);
    const write = await as(desk, "POST", "/housekeeping/tasks", {
      roomId: roomIds["201"],
      type: "deep_clean",
    });
    expect(write.status).toBe(403);
  });

  it("creates the default checklists on first look", async () => {
    const res = await as(owner, "GET", "/housekeeping/checklists");
    expect(res.status).toBe(200);
    expect(res.json).toHaveLength(4);
    expect(
      res.json.find((t: { taskType: string }) => t.taskType === "checkout").items,
    ).toHaveLength(8);
    // Housekeepers cannot edit templates.
    const id = res.json[0].id;
    expect(
      (await as(housekeeper, "PATCH", `/housekeeping/checklists/${id}`, { name: "Mine" })).status,
    ).toBe(403);
  });

  it("runs a task from creation to Ready, with a failed inspection on the way", async () => {
    const created = await call(`${base}/housekeeping/tasks`, {
      method: "POST",
      cookie: owner.cookie,
      body: { roomId: roomIds["201"], type: "deep_clean" },
      headers: { "x-tenant-id": owner.tenantId, "idempotency-key": "hk-create-1" },
    });
    expect(created.status).toBe(201);
    taskId = created.json.id;
    // Same idempotency key: same answer, no second task.
    const replay = await call(`${base}/housekeeping/tasks`, {
      method: "POST",
      cookie: owner.cookie,
      body: { roomId: roomIds["201"], type: "deep_clean" },
      headers: { "x-tenant-id": owner.tenantId, "idempotency-key": "hk-create-1" },
    });
    expect(replay.json.id).toBe(taskId);
    const dupe = await as(owner, "POST", "/housekeeping/tasks", {
      roomId: roomIds["201"],
      type: "touch_up",
    });
    expect(dupe.status).toBe(409);
    expect(dupe.json.error.code).toBe("open_task_exists");

    const start = await as(housekeeper, "POST", `/housekeeping/tasks/${taskId}/start`, {});
    expect(start.status).toBe(200);
    expect(start.json.status).toBe("cleaning");

    const early = await as(housekeeper, "POST", `/housekeeping/tasks/${taskId}/finish`, {});
    expect(early.status).toBe(422);
    expect(early.json.error.code).toBe("checklist_incomplete");

    const detail = await as(housekeeper, "GET", `/housekeeping/tasks/${taskId}`);
    expect(detail.json.assignee.id).toBe(housekeeper.userId);
    for (const item of detail.json.items) {
      const tick = await as(
        housekeeper,
        "PATCH",
        `/housekeeping/tasks/${taskId}/items/${item.id}`,
        { done: true },
      );
      expect(tick.status).toBe(200);
    }
    const done = await as(housekeeper, "POST", `/housekeeping/tasks/${taskId}/finish`, {});
    expect(done.json.status).toBe("awaiting_inspection");

    // Housekeepers cannot inspect.
    const self = await as(housekeeper, "POST", `/housekeeping/tasks/${taskId}/inspect`, {
      result: "pass",
    });
    expect(self.status).toBe(403);

    const fail = await as(owner, "POST", `/housekeeping/tasks/${taskId}/inspect`, {
      result: "fail",
      note: "Curtains still dusty",
      reopenItemIds: [detail.json.items[1].id],
    });
    expect(fail.status).toBe(200);
    expect(fail.json.status).toBe("cleaning");

    const board = await as(housekeeper, "GET", "/housekeeping/tasks");
    expect(board.json.team).toContainEqual(
      expect.objectContaining({
        id: housekeeper.userId,
        state: expect.objectContaining({ kind: "cleaning", roomNumber: "201" }),
      }),
    );
    const row = board.json.tasks.find((t: { id: string }) => t.id === taskId);
    expect(row).toMatchObject({ inspectionNote: "Curtains still dusty", failCount: 1 });

    await as(
      housekeeper,
      "PATCH",
      `/housekeeping/tasks/${taskId}/items/${detail.json.items[1].id}`,
      {
        done: true,
      },
    );
    await as(housekeeper, "POST", `/housekeeping/tasks/${taskId}/finish`, {});
    const pass = await as(owner, "POST", `/housekeeping/tasks/${taskId}/inspect`, {
      result: "pass",
    });
    expect(pass.json.status).toBe("ready");
    const rooms = await as(owner, "GET", "/rooms");
    const room = rooms.json.find((r: { id: string }) => r.id === roomIds["201"]);
    expect(room).toMatchObject({ status: "vacant_clean", housekeepingStatus: "inspected" });

    const history = await as(owner, "GET", "/housekeeping/history");
    expect(history.json.items.map((t: { id: string }) => t.id)).toContain(taskId);
  });

  it("runs the stay-over seam (supervisor only)", async () => {
    expect((await as(housekeeper, "POST", "/housekeeping/stay-over-tasks", {})).status).toBe(403);
    const run = await as(owner, "POST", "/housekeeping/stay-over-tasks", {});
    expect(run.status).toBe(200);
    expect(run.json).toMatchObject({ created: [], skipped: 0 });
  });
});

describe("maintenance API", () => {
  let ticketId = "";

  it("logs a ticket that blocks the room, then resolves it into a touch-up task", async () => {
    const created = await as(housekeeper, "POST", "/housekeeping/maintenance", {
      roomId: roomIds["202"],
      title: "Toilet flush broken",
      category: "plumbing",
      priority: "urgent",
      assignedTo: fixer.userId,
      blockRoom: true,
    });
    expect(created.status).toBe(201);
    expect(created.json.number).toBe("MT-0001");
    ticketId = created.json.id;

    const blocks = await as(owner, "GET", `/room-blocks?roomId=${roomIds["202"]}`);
    expect(blocks.json).toHaveLength(1);
    const rooms = await as(owner, "GET", "/rooms");
    expect(rooms.json.find((r: { id: string }) => r.id === roomIds["202"]).status).toBe(
      "out_of_order",
    );

    const list = await as(fixer, "GET", "/housekeeping/maintenance");
    expect(list.json.tickets[0]).toMatchObject({
      number: "MT-0001",
      blocksRoom: true,
      assignee: { id: fixer.userId },
    });
    expect(list.json.counts.blockingRooms).toBe(1);

    expect(
      (await as(fixer, "POST", `/housekeeping/maintenance/${ticketId}/start`, {})).json.status,
    ).toBe("in_progress");
    const noNote = await as(fixer, "POST", `/housekeeping/maintenance/${ticketId}/resolve`, {});
    expect(noNote.status).toBe(422);
    const resolved = await as(fixer, "POST", `/housekeeping/maintenance/${ticketId}/resolve`, {
      note: "Replaced the valve",
    });
    expect(resolved.status).toBe(200);
    expect(resolved.json.touchUpTaskId).toEqual(expect.any(String));

    const after = await as(owner, "GET", "/rooms");
    expect(after.json.find((r: { id: string }) => r.id === roomIds["202"]).status).toBe(
      "vacant_dirty",
    );
    const board = await as(owner, "GET", "/housekeeping/tasks?q=202");
    expect(board.json.tasks[0]).toMatchObject({ type: "touch_up", source: "maintenance" });
  });

  it("refuses unknown assignees and a block without a room", async () => {
    const bad = await as(owner, "POST", "/housekeeping/maintenance", {
      location: "Lobby",
      title: "Lift",
      category: "other",
      priority: "low",
      blockRoom: true,
    });
    expect(bad.status).toBe(422);
    const who = await as(owner, "POST", "/housekeeping/maintenance", {
      roomId: roomIds["203"],
      title: "Lamp",
      category: "electrical",
      priority: "low",
      assignedTo: housekeeper.userId,
    });
    expect(who.status).toBe(422);
    expect(who.json.error.code).toBe("not_assignable");
  });

  it("streams housekeeping events to housekeepers, skipping unrelated topics", async () => {
    const { app } = await import("./helpers");
    const res = await app.request(`http://localhost:3000/api/v1${base}/housekeeping/events`, {
      headers: { cookie: housekeeper.cookie, "x-tenant-id": owner.tenantId, "last-event-id": "0" },
    });
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let text = "";
    while (!text.includes("maintenance.ticket_changed")) {
      const { value, done } = await reader.read();
      if (done) break;
      text += decoder.decode(value);
    }
    await reader.cancel();
    expect(text).toMatch(/event: housekeeping\ndata: \{"topic":"housekeeping.task_changed"/);
    expect(text).toContain("maintenance.ticket_changed");
  });
});
