import { addDays, dayOfWeek, todayIn } from "@resovia/core/rates";
import { schema, withTenant } from "@resovia/db";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { getAuth } from "../src/auth";
import { deliverPendingPush, setPushDriver, type PushMessage } from "../src/lib/push";
import { call, signUp, unique, type Session } from "./helpers";

type Member = Session & { email: string };
let owner: Member;
let housekeeper: Member;
let desk: Member;
let base = "";
let deluxe = "";
const roomIds: Record<string, string> = {};
const DHAKA = { lat: 23.8103, lng: 90.4125 };

const as = (
  who: Member,
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
) =>
  call(`${base}${path}`, {
    method,
    cookie: who.cookie,
    body,
    headers: { "x-tenant-id": owner.tenantId, ...headers },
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

const outbox = () =>
  withTenant({ tenantId: owner.tenantId }, (tx) =>
    tx.select().from(schema.pushOutbox).orderBy(schema.pushOutbox.createdAt),
  );

/** Account routes (not under the property) for the owner's business. */
const mine = (who: Member, path: string, body: unknown) =>
  call(path, {
    method: "POST",
    cookie: who.cookie,
    body,
    headers: { "x-tenant-id": owner.tenantId },
  });

const key = () => `test-${unique("k")}`;

beforeAll(async () => {
  owner = await signUp({ businessName: "Staff App Test Hotel" });
  await withTenant({ tenantId: owner.tenantId }, (tx) =>
    tx.update(schema.subscriptions).set({ planCode: "business" }),
  );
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
  desk = await join("front_desk");
});

afterEach(() => setPushDriver(null));

describe("native sign-in", () => {
  it("returns a bearer token that works without cookies", async () => {
    const res = await getAuth().handler(
      new Request("http://localhost:3000/api/auth/sign-in/email", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: housekeeper.email, password: "password123" }),
      }),
    );
    expect(res.status).toBe(200);
    const token = res.headers.get("set-auth-token");
    expect(token).toBeTruthy();
    const me = await call("/me", {
      headers: { authorization: `Bearer ${token}`, "x-tenant-id": owner.tenantId },
    });
    expect(me.status).toBe(200);
    expect(me.json.current).toMatchObject({ role: "housekeeping", tenantId: owner.tenantId });
    const bad = await call("/me", { headers: { authorization: "Bearer nope" } });
    expect(bad.status).toBe(401);
  });
});

describe("push devices", () => {
  it("registers, refreshes and removes this phone", async () => {
    const bad = await mine(housekeeper, "/me/push-devices", {
      token: "fcm-not-expo-token",
      platform: "android",
    });
    expect(bad.status).toBe(422);
    const token = "ExponentPushToken[hk-phone-0001]";
    const first = await mine(housekeeper, "/me/push-devices", {
      token,
      platform: "android",
      locale: "bn",
      appVersion: "1.0.0",
    });
    expect(first.status).toBe(200);
    const again = await mine(housekeeper, "/me/push-devices", {
      token,
      platform: "android",
      locale: "bn",
      appVersion: "1.0.1",
    });
    expect(again.json.id).toBe(first.json.id);
    const devices = await withTenant({ tenantId: owner.tenantId }, (tx) =>
      tx.select().from(schema.pushDevices),
    );
    expect(devices).toHaveLength(1);
    expect(devices[0]).toMatchObject({ userId: housekeeper.userId, appVersion: "1.0.1" });
  });
});

describe("housekeeping push", () => {
  let taskId = "";
  it("tells a housekeeper about a task assigned to them, in their language", async () => {
    const created = await as(owner, "POST", "/housekeeping/tasks", {
      roomId: roomIds["201"],
      type: "deep_clean",
      assignedTo: housekeeper.userId,
    });
    expect(created.status).toBe(201);
    taskId = created.json.id;
    const rows = (await outbox()).filter((r) => r.kind === "hk_task_assigned");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ userId: housekeeper.userId, status: "pending" });
    expect(rows[0]!.params).toMatchObject({ room: "201", task: "deep_clean" });

    const sent: PushMessage[] = [];
    const counts = await deliverPendingPush(owner.tenantId, async (messages) => {
      sent.push(...messages);
      return messages.map(() => ({ ok: true as const }));
    });
    expect(counts).toEqual({ sent: 1, failed: 0, noDevice: 0 });
    expect(sent[0]).toMatchObject({
      to: "ExponentPushToken[hk-phone-0001]",
      title: "রুম 201: ডিপ ক্লিন",
      data: { screen: "hk_task", id: taskId, kind: "hk_task_assigned" },
    });
    expect((await outbox()).find((r) => r.id === rows[0]!.id)?.status).toBe("sent");
  });

  it("does not notify someone who takes a task themselves", async () => {
    const before = (await outbox()).length;
    const created = await as(housekeeper, "POST", "/housekeeping/tasks", {
      roomId: roomIds["202"],
      type: "touch_up",
      assignedTo: housekeeper.userId,
    });
    expect(created.status).toBe(201);
    expect((await outbox()).length).toBe(before);
  });

  it("tells the housekeeper when an inspection fails, and drops a dead token", async () => {
    const t = (path: string, body: unknown = {}) =>
      as(housekeeper, "POST", `/housekeeping/tasks/${taskId}/${path}`, body);
    expect((await t("start")).status).toBe(200);
    const detail = await as(housekeeper, "GET", `/housekeeping/tasks/${taskId}`);
    for (const item of detail.json.items as { id: string }[]) {
      await as(housekeeper, "PATCH", `/housekeeping/tasks/${taskId}/items/${item.id}`, {
        done: true,
      });
    }
    expect((await t("finish")).status).toBe(200);
    const fail = await as(owner, "POST", `/housekeeping/tasks/${taskId}/inspect`, {
      result: "fail",
      note: "Mirror smudged",
    });
    expect(fail.status).toBe(200);
    const row = (await outbox()).find((r) => r.kind === "hk_inspection_failed");
    expect(row).toMatchObject({ userId: housekeeper.userId, status: "pending" });
    expect(row!.params).toMatchObject({ room: "201", note: "Mirror smudged" });

    const counts = await deliverPendingPush(owner.tenantId, async (messages) =>
      messages.map(() => ({ ok: false as const, gone: true, error: "DeviceNotRegistered" })),
    );
    expect(counts.noDevice).toBe(1);
    const [device] = await withTenant({ tenantId: owner.tenantId }, (tx) =>
      tx.select().from(schema.pushDevices),
    );
    expect(device!.disabledAt).not.toBeNull();
  });

  it("retries a failed send and gives up after five attempts", async () => {
    await mine(housekeeper, "/me/push-devices", {
      token: "ExponentPushToken[hk-phone-0002]",
      platform: "ios",
      locale: "en",
    });
    const created = await as(owner, "POST", "/housekeeping/tasks", {
      roomId: roomIds["203"],
      type: "deep_clean",
      assignedTo: housekeeper.userId,
    });
    expect(created.status).toBe(201);
    const down = async (messages: PushMessage[]) =>
      messages.map(() => ({ ok: false as const, gone: false, error: "503 from push service" }));
    for (let i = 0; i < 5; i++) await deliverPendingPush(owner.tenantId, down);
    const row = (await outbox()).filter((r) => r.kind === "hk_task_assigned").at(-1)!;
    expect(row).toMatchObject({
      status: "failed",
      attempts: 5,
      lastError: "503 from push service",
    });
  });
});

describe("self check-in", () => {
  const check = (
    who: Member,
    action: "in" | "out",
    body: Record<string, unknown>,
    idem: string | null = key(),
  ) => as(who, "POST", `/staff/me/check-${action}`, body, idem ? { "idempotency-key": idem } : {});

  it("shows my day and the rules", async () => {
    const me = await as(housekeeper, "GET", "/staff/me");
    expect(me.status).toBe(200);
    expect(me.json).toMatchObject({
      staff: { name: "Test Owner" },
      settings: { selfCheckIn: true, hasFence: false, requireLocation: true },
      // Friday is the default weekly day off.
      day: { state: dayOfWeek(me.json.today) === 5 ? "off" : "not_marked" },
      open: null,
    });
    expect(me.json.recent).toHaveLength(7);
  });

  it("needs an idempotency key and a location", async () => {
    expect((await check(housekeeper, "in", { location: DHAKA }, null)).status).toBe(422);
    const noLoc = await check(housekeeper, "in", { location: null });
    expect(noLoc.status).toBe(422);
    expect(noLoc.json.error.code).toBe("location_required");
  });

  it("refuses phone times in the future or over a day old", async () => {
    const future = await check(housekeeper, "in", {
      location: DHAKA,
      at: new Date(Date.now() + 10 * 60_000).toISOString(),
    });
    expect(future.status).toBe(422);
    const old = await check(housekeeper, "in", {
      location: DHAKA,
      at: new Date(Date.now() - 25 * 3_600_000).toISOString(),
      queued: true,
    });
    expect(old.status).toBe(422);
  });

  it("checks in once; a retry with the same key replays", async () => {
    const idem = key();
    const first = await check(housekeeper, "in", { location: { ...DHAKA, accuracyM: 12 } }, idem);
    expect(first.status).toBe(200);
    expect(first.json).toMatchObject({ action: "in", inside: null, distanceM: null });
    const replay = await check(housekeeper, "in", { location: { ...DHAKA, accuracyM: 12 } }, idem);
    expect(replay.status).toBe(200);
    expect(replay.res.headers.get("idempotent-replayed")).toBe("true");
    expect(replay.json.recordId).toBe(first.json.recordId);
    const twice = await check(housekeeper, "in", { location: DHAKA });
    expect(twice.status).toBe(409);
    expect(twice.json.error.code).toBe("already_checked_in");
    const me = await as(housekeeper, "GET", "/staff/me");
    expect(me.json.day.state).toBe("present");
    expect(me.json.open).not.toBeNull();
  });

  it("lets approvers set a fence; outside is refused or flagged", async () => {
    const far = { lat: DHAKA.lat + 0.05, lng: DHAKA.lng }; // about 5.5 km north
    expect((await as(housekeeper, "PUT", "/staff/self-check-in", { fence: DHAKA })).status).toBe(
      403,
    );
    const set = await as(owner, "PUT", "/staff/self-check-in", {
      fence: DHAKA,
      radiusM: 150,
      outsideFence: "refuse",
    });
    expect(set.status).toBe(200);
    expect(set.json).toMatchObject({ fence: { ...DHAKA, radiusM: 150 }, outsideFence: "refuse" });

    const refused = await check(housekeeper, "out", { location: { ...far, accuracyM: 20 } });
    expect(refused.status).toBe(403);
    expect(refused.json.error.code).toBe("outside_fence");

    await as(owner, "PUT", "/staff/self-check-in", { outsideFence: "flag" });
    const flagged = await check(housekeeper, "out", { location: { ...far, accuracyM: 20 } });
    expect(flagged.status).toBe(200);
    expect(flagged.json).toMatchObject({ action: "out", inside: false });
    expect(flagged.json.distanceM).toBeGreaterThan(5000);

    const again = await check(housekeeper, "out", { location: DHAKA });
    expect(again.status).toBe(409);
    expect(again.json.error.code).toBe("not_checked_in");

    // The web attendance screen shows where the check-in came from.
    const day = await as(owner, "GET", "/staff/attendance");
    const me = await as(housekeeper, "GET", "/staff/me");
    const row = day.json.rows.find(
      (r: { staff: { id: string } }) => r.staff.id === me.json.staff.id,
    );
    const kinds = row.remarks.map((r: { kind: string }) => r.kind);
    expect(kinds).toContain("self_check_in");
    expect(kinds).toContain("outside_fence");
  });

  it("can be turned off, and needs a staff profile", async () => {
    await as(owner, "PUT", "/staff/self-check-in", { selfCheckIn: false });
    const off = await check(desk, "in", { location: DHAKA });
    expect(off.status).toBe(403);
    expect(off.json.error.code).toBe("self_check_in_off");
    await as(owner, "PUT", "/staff/self-check-in", { selfCheckIn: true, fence: null });
    const ok = await check(desk, "in", { location: DHAKA });
    expect(ok.status).toBe(200);
  });

  it("is part of Team & HR: locked on Starter", async () => {
    await withTenant({ tenantId: owner.tenantId }, (tx) =>
      tx.update(schema.subscriptions).set({ planCode: "starter" }),
    );
    expect((await as(housekeeper, "GET", "/staff/me")).status).toBe(402);
    await withTenant({ tenantId: owner.tenantId }, (tx) =>
      tx.update(schema.subscriptions).set({ planCode: "business" }),
    );
  });
});

describe("approvals push", () => {
  it("tells approvers about a correction request, not the requester", async () => {
    const me = await as(housekeeper, "GET", "/staff/me");
    const yesterday = addDays(todayIn("Asia/Dhaka"), -1);
    await as(owner, "POST", "/staff/attendance/mark", {
      date: yesterday,
      entries: [{ staffId: me.json.staff.id, status: "absent" }],
    });
    const hr = await join("hr");
    const req = await as(hr, "POST", "/staff/attendance/corrections", {
      staffId: me.json.staff.id,
      date: yesterday,
      status: "present",
      checkIn: "08:00",
      reason: "Forgot to check in",
    });
    expect(req.status).toBe(201);
    const rows = (await outbox()).filter((r) => r.kind === "staff_correction_requested");
    expect(rows.map((r) => r.userId).sort()).toEqual([owner.userId].sort());
    expect(rows[0]!.params).toMatchObject({ name: "Test Owner", date: yesterday });
  });
});

describe("front desk day", () => {
  it("lists arrivals, departures and in-house guests", async () => {
    expect((await as(housekeeper, "GET", "/front-desk/today")).status).toBe(403);
    const today = todayIn("Asia/Dhaka");
    const b = await as(desk, "POST", "/bookings", {
      guest: { fullName: "Nusrat Jahan", phone: "+8801911000001" },
      source: "phone",
      rooms: [{ roomTypeId: deluxe, roomId: null, checkIn: today, checkOut: addDays(today, 2) }],
    });
    expect(b.status, JSON.stringify(b.json)).toBe(201);
    const day = await as(desk, "GET", "/front-desk/today");
    expect(day.status).toBe(200);
    expect(day.json.date).toBe(today);
    expect(day.json.arrivals.map((r: { code: string }) => r.code)).toContain(b.json.code);
    expect(day.json.departures).toEqual([]);
    const later = await as(desk, "GET", `/front-desk/today?date=${addDays(today, 2)}`);
    expect(later.json.arrivals).toEqual([]);
  });
});

describe("push cron", () => {
  it("is hidden without the secret", async () => {
    expect((await call("/cron/push", { method: "POST" })).status).toBe(404);
    process.env.PUSH_CRON_SECRET = "push-secret";
    const r = await call("/cron/push", {
      method: "POST",
      headers: { "x-cron-secret": "push-secret" },
    });
    expect(r.status).toBe(200);
    expect(r.json).toHaveProperty("tenants");
    delete process.env.PUSH_CRON_SECRET;
  });
});

describe("cleanup", () => {
  it("removes the device on sign-out", async () => {
    const r = await mine(housekeeper, "/me/push-devices/remove", {
      token: "ExponentPushToken[hk-phone-0002]",
    });
    expect(r.json.removed).toBe(1);
    const left = await withTenant({ tenantId: owner.tenantId }, (tx) =>
      tx
        .select()
        .from(schema.pushDevices)
        .where(eq(schema.pushDevices.token, "ExponentPushToken[hk-phone-0002]")),
    );
    expect(left).toHaveLength(0);
  });
});
