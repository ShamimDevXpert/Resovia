import { schema, withTenant } from "@resovia/db";
import { todayIn } from "@resovia/core/rates";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { call, signUp, unique, type Session } from "./helpers";

type Member = Session & { email: string };

/** Owner invites a new user with `role`; returns that user's session pinned to the owner's tenant. */
async function joinAs(owner: Member, role: string) {
  const email = `${unique(role)}@example.test`;
  const created = await call("/invites", {
    method: "POST",
    cookie: owner.cookie,
    body: { email, role },
  });
  const token = String(created.json.inviteUrl).split("/").at(-1)!;
  const member = await signUp({ email });
  await call(`/invites/${token}/accept`, { method: "POST", cookie: member.cookie });
  return { cookie: member.cookie, headers: { "x-tenant-id": owner.tenantId } };
}

const today = () => todayIn("Asia/Dhaka");
const plusDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

let owner: Member;
let base: string;
const as = (method: string, path: string, body?: unknown) =>
  call(`${base}${path}`, { method, cookie: owner.cookie, body });

beforeAll(async () => {
  owner = await signUp({ businessName: "Rooms Test Resort" });
  base = `/properties/${owner.propertyId}`;
});

describe("room types", () => {
  it("creates, lists with room counts, updates and deletes an empty type", async () => {
    const created = await as("POST", "/room-types", {
      code: "DLX",
      name: "Deluxe",
      baseRatePaisa: 500_000,
      maxAdults: 2,
      maxChildren: 1,
      maxOccupancy: 3,
      amenities: ["wifi", "ac"],
    });
    expect(created.status).toBe(201);
    expect(created.json).toMatchObject({ code: "DLX", roomCount: 0, amenities: ["wifi", "ac"] });

    const dup = await as("POST", "/room-types", { code: "DLX", name: "Again", baseRatePaisa: 1 });
    expect(dup.status).toBe(409);
    expect(dup.json.error.code).toBe("code_taken");

    const patched = await as("PATCH", `/room-types/${created.json.id}`, { baseRatePaisa: 550_000 });
    expect(patched.json.baseRatePaisa).toBe(550_000);

    const removed = await as("DELETE", `/room-types/${created.json.id}`);
    expect(removed.json).toEqual({ id: created.json.id, deleted: true });
  });

  it("rejects occupancy below the adult count and bad money", async () => {
    const res = await as("POST", "/room-types", {
      code: "BAD",
      name: "Bad",
      baseRatePaisa: 1,
      maxAdults: 4,
      maxOccupancy: 2,
    });
    expect(res.status).toBe(422);
    const neg = await as("POST", "/room-types", { code: "NEG", name: "Neg", baseRatePaisa: -5 });
    expect(neg.status).toBe(422);
  });
});

describe("rooms and out-of-order periods", () => {
  let typeId = "";
  let roomIds: string[] = [];

  beforeAll(async () => {
    const t = await as("POST", "/room-types", {
      code: "STD",
      name: "Standard",
      baseRatePaisa: 300_000,
    });
    typeId = t.json.id;
    const bulk = await as("POST", "/rooms/bulk", {
      roomTypeId: typeId,
      floor: 1,
      from: 101,
      to: 104,
    });
    expect(bulk.status).toBe(201);
    roomIds = bulk.json.map((r: { id: string }) => r.id);
  });

  it("bulk-creates numbered rooms and lists them in order", async () => {
    const list = await as("GET", "/rooms");
    expect(list.json.map((r: { number: string }) => r.number)).toEqual([
      "101",
      "102",
      "103",
      "104",
    ]);
    expect(list.json[0]).toMatchObject({
      floor: 1,
      status: "vacant_clean",
      housekeepingStatus: "clean",
    });
    const types = await as("GET", "/room-types");
    expect(types.json.find((t: { id: string }) => t.id === typeId).roomCount).toBe(4);
  });

  it("refuses a duplicate room number and deleting a type that has rooms", async () => {
    const dup = await as("POST", "/rooms", { roomTypeId: typeId, number: "101" });
    expect(dup.status).toBe(409);
    expect(dup.json.error.code).toBe("room_number_taken");
    const del = await as("DELETE", `/room-types/${typeId}`);
    expect(del.status).toBe(409);
    expect(del.json.error.code).toBe("room_type_in_use");
  });

  it("setting a room out of order opens a block from today; setting it vacant ends it", async () => {
    const off = await as("PATCH", `/rooms/${roomIds[0]}`, {
      status: "out_of_order",
      blockReason: "renovation",
    });
    expect(off.json.status).toBe("out_of_order");
    const blocks = await as("GET", `/room-blocks?roomId=${roomIds[0]}`);
    expect(blocks.json).toEqual([
      expect.objectContaining({ startDate: today(), endDate: null, reason: "renovation" }),
    ]);

    const back = await as("PATCH", `/rooms/${roomIds[0]}`, { status: "vacant_dirty" });
    expect(back.json.status).toBe("vacant_dirty");
    const after = await as("GET", `/room-blocks?roomId=${roomIds[0]}`);
    expect(after.json).toEqual([]);
  });

  it("a block covering today marks the room out of order; deleting it releases the room", async () => {
    const created = await as("POST", "/room-blocks", {
      roomId: roomIds[1],
      startDate: plusDays(today(), -1),
      endDate: plusDays(today(), 2),
      reason: "maintenance",
    });
    expect(created.status).toBe(201);
    const rooms = await as("GET", "/rooms");
    expect(rooms.json.find((r: { id: string }) => r.id === roomIds[1]).status).toBe("out_of_order");

    const overlap = await as("POST", "/room-blocks", {
      roomId: roomIds[1],
      startDate: plusDays(today(), 1),
      endDate: null,
    });
    expect(overlap.status).toBe(409);
    expect(overlap.json.error.code).toBe("block_overlap");

    await as("DELETE", `/room-blocks/${created.json.id}`);
    const again = await as("GET", "/rooms");
    expect(again.json.find((r: { id: string }) => r.id === roomIds[1]).status).toBe("vacant_dirty");
  });

  it("a future block leaves today's status alone and rejects end before start", async () => {
    const future = await as("POST", "/room-blocks", {
      roomId: roomIds[2],
      startDate: plusDays(today(), 10),
      endDate: plusDays(today(), 12),
    });
    expect(future.status).toBe(201);
    const rooms = await as("GET", "/rooms");
    expect(rooms.json.find((r: { id: string }) => r.id === roomIds[2]).status).toBe("vacant_clean");
    const bad = await as("POST", "/room-blocks", {
      roomId: roomIds[2],
      startDate: plusDays(today(), 20),
      endDate: plusDays(today(), 20),
    });
    expect(bad.status).toBe(422);
  });

  it("bulk status skips nothing silently: out-of-order rooms make it fail", async () => {
    const okRes = await as("POST", "/rooms/bulk-status", {
      roomIds: [roomIds[2], roomIds[3]],
      housekeepingStatus: "dirty",
      status: "vacant_dirty",
    });
    expect(okRes.status).toBe(200);
    expect(
      okRes.json.every((r: { housekeepingStatus: string }) => r.housekeepingStatus === "dirty"),
    ).toBe(true);

    await as("PATCH", `/rooms/${roomIds[3]}`, { status: "out_of_order" });
    const locked = await as("POST", "/rooms/bulk-status", {
      roomIds: [roomIds[3]],
      status: "vacant_clean",
    });
    expect(locked.status).toBe(409);
    expect(locked.json.error.code).toBe("status_locked");
  });

  it("will not set a room to occupied by hand", async () => {
    const res = await as("PATCH", `/rooms/${roomIds[2]}`, { status: "occupied" });
    expect(res.status).toBe(422);
  });
});

describe("rate calendar", () => {
  let typeId = "";
  // 2027-03-05 is a Friday.
  const FRI = "2027-03-05";

  beforeAll(async () => {
    const t = await as("POST", "/room-types", {
      code: "CAL",
      name: "Calendar",
      baseRatePaisa: 400_000,
    });
    typeId = t.json.id;
    await as("POST", "/rooms/bulk", { roomTypeId: typeId, from: 501, to: 502 });
  });

  const grid = async (from: string, to: string) => {
    const res = await as("GET", `/availability?from=${from}&to=${to}`);
    expect(res.status).toBe(200);
    const row = res.json.find((r: { roomTypeId: string }) => r.roomTypeId === typeId);
    return new Map<string, Record<string, unknown>>(
      row.days.map((d: { date: string }) => [d.date, d]),
    );
  };

  it("applies a weekend rule, a season over it and an override over both", async () => {
    await as("POST", "/rate-plans", {
      kind: "weekend",
      name: "Weekend",
      roomTypeId: typeId,
      adjustmentMode: "percent",
      adjustmentValue: 2500,
    });
    const season = await as("POST", "/rate-plans", {
      kind: "seasonal",
      name: "Spring fair",
      roomTypeId: typeId,
      startDate: "2027-03-06",
      endDate: "2027-03-08",
      adjustmentMode: "fixed",
      adjustmentValue: 700_000,
    });
    expect(season.status).toBe(201);
    const put = await as("PUT", "/rate-overrides", {
      roomTypeIds: [typeId],
      from: "2027-03-07",
      to: "2027-03-08",
      pricePaisa: 450_000,
    });
    expect(put.json).toEqual({ nights: 1, changed: 1 });

    const days = await grid(FRI, "2027-03-09");
    expect(days.get("2027-03-05")).toMatchObject({
      price: 500_000,
      priceSource: "weekend",
      total: 2,
    });
    expect(days.get("2027-03-06")).toMatchObject({ price: 700_000, priceSource: "seasonal" });
    expect(days.get("2027-03-07")).toMatchObject({ price: 450_000, priceSource: "override" });
    expect(days.get("2027-03-08")).toMatchObject({ price: 400_000, priceSource: "base" });
  });

  it("closes a range on chosen weekdays and reopens it without touching prices", async () => {
    const close = await as("PUT", "/rate-overrides", {
      roomTypeIds: [typeId],
      from: "2027-03-01",
      to: "2027-03-15",
      daysOfWeek: [5],
      closed: true,
      minStay: 2,
    });
    expect(close.json.nights).toBe(2);
    let days = await grid("2027-03-01", "2027-03-15");
    expect(days.get("2027-03-05")).toMatchObject({ closed: true, minStay: 2 });
    expect(days.get("2027-03-12")).toMatchObject({ closed: true });
    expect(days.get("2027-03-06")).toMatchObject({ closed: false, minStay: 1 });
    expect(days.get("2027-03-07")).toMatchObject({ price: 450_000 });

    await as("PUT", "/rate-overrides", {
      roomTypeIds: [typeId],
      from: "2027-03-01",
      to: "2027-03-15",
      closed: false,
      minStay: null,
      pricePaisa: null,
    });
    days = await grid("2027-03-01", "2027-03-15");
    expect(days.get("2027-03-05")).toMatchObject({ closed: false, priceSource: "weekend" });
    const rows = await as("GET", "/rate-overrides?from=2027-03-01&to=2027-03-15");
    expect(rows.json).toEqual([]);
  });

  it("counts out-of-order rooms as blocked in the grid", async () => {
    const rooms = await as("GET", "/rooms");
    const room = rooms.json.find((r: { number: string }) => r.number === "501");
    await as("POST", "/room-blocks", {
      roomId: room.id,
      startDate: "2027-03-10",
      endDate: "2027-03-12",
    });
    const days = await grid("2027-03-09", "2027-03-13");
    expect(days.get("2027-03-09")).toMatchObject({ blocked: 0, free: 2 });
    expect(days.get("2027-03-10")).toMatchObject({ blocked: 1, free: 1 });
    expect(days.get("2027-03-12")).toMatchObject({ blocked: 0, free: 2 });
  });

  it("validates ranges and rule shapes", async () => {
    expect((await as("GET", "/availability?from=2027-03-05&to=2027-03-05")).status).toBe(422);
    expect((await as("GET", "/availability?from=2027-01-01&to=2028-03-01")).status).toBe(422);
    const noStart = await as("POST", "/rate-plans", {
      kind: "seasonal",
      name: "No start",
      adjustmentMode: "amount",
      adjustmentValue: 100,
    });
    expect(noStart.status).toBe(422);
    const empty = await as("PUT", "/rate-overrides", {
      roomTypeIds: [typeId],
      from: "2027-03-01",
      to: "2027-03-02",
    });
    expect(empty.status).toBe(422);
  });
});

describe("discounts and promo codes", () => {
  let typeId = "";

  beforeAll(async () => {
    const t = await as("POST", "/room-types", {
      code: "PRM",
      name: "Promo",
      baseRatePaisa: 500_000,
    });
    typeId = t.json.id;
  });

  it("creates a discount with codes, checks a code case-insensitively and picks the best", async () => {
    const auto = await as("POST", "/discounts", {
      name: "Long stay 10%",
      type: "percent",
      value: 1000,
      minNights: 3,
      autoApply: true,
    });
    expect(auto.status).toBe(201);
    const big = await as("POST", "/discounts", {
      name: "VIP ৳2,500",
      type: "fixed",
      value: 250_000,
    });
    const code = await as("POST", "/promo-codes", {
      discountId: big.json.id,
      code: "vip2500",
      maxUses: 10,
    });
    expect(code.status).toBe(201);
    expect(code.json.code).toBe("VIP2500");

    const generated = await as("POST", "/promo-codes", { discountId: big.json.id });
    expect(generated.json.code).toMatch(/^[A-Z2-9]{8}$/);

    const dup = await as("POST", "/promo-codes", { discountId: big.json.id, code: "VIP2500" });
    expect(dup.status).toBe(409);

    const stay = {
      roomTypeId: typeId,
      checkIn: "2027-04-01",
      checkOut: "2027-04-04",
      subtotalPaisa: 1_500_000,
    };
    const valid = await as("POST", "/promo-codes/validate", { ...stay, code: " Vip2500 " });
    expect(valid.json).toEqual({
      valid: true,
      reason: null,
      applied: {
        discountId: big.json.id,
        name: "VIP ৳2,500",
        amountPaisa: 250_000,
        source: "promo",
        code: "VIP2500",
      },
    });

    const bogus = await as("POST", "/promo-codes/validate", { ...stay, code: "NOPE" });
    expect(bogus.json).toMatchObject({
      valid: false,
      reason: "unknown_code",
      applied: { source: "auto", amountPaisa: 150_000 },
    });

    const list = await as("GET", "/discounts");
    expect(list.json.find((d: { id: string }) => d.id === big.json.id).promoCodeCount).toBe(2);
  });

  it("rejects a percentage above 100% and a used-up code", async () => {
    const bad = await as("POST", "/discounts", {
      name: "Too much",
      type: "percent",
      value: 12_000,
    });
    expect(bad.status).toBe(422);

    const d = await as("POST", "/discounts", { name: "Once", type: "fixed", value: 1000 });
    const c = await as("POST", "/promo-codes", {
      discountId: d.json.id,
      code: "ONCE1",
      maxUses: 1,
    });
    await withTenant({ tenantId: owner.tenantId }, (tx) =>
      tx.update(schema.promoCodes).set({ usedCount: 1 }).where(eq(schema.promoCodes.id, c.json.id)),
    );
    const res = await as("POST", "/promo-codes/validate", {
      code: "ONCE1",
      roomTypeId: typeId,
      checkIn: "2027-04-01",
      checkOut: "2027-04-02",
      subtotalPaisa: 500_000,
    });
    expect(res.json).toMatchObject({ valid: false, reason: "used_up" });
  });
});

describe("access", () => {
  it("housekeeping can read rooms but not change them or see rates", async () => {
    const hk = await joinAs(owner, "housekeeping");
    const read = await call(`${base}/rooms`, hk);
    expect(read.status).toBe(200);
    const write = await call(`${base}/rooms`, {
      ...hk,
      method: "POST",
      body: { roomTypeId: read.json[0]?.roomTypeId ?? crypto.randomUUID(), number: "999" },
    });
    expect(write.status).toBe(403);
    const ratesRes = await call(`${base}/rate-plans`, hk);
    expect(ratesRes.status).toBe(403);
  });

  it("front desk can read the calendar but not change prices", async () => {
    const fd = await joinAs(owner, "front_desk");
    expect((await call(`${base}/availability?from=2027-03-01&to=2027-03-02`, fd)).status).toBe(200);
    const put = await call(`${base}/rate-overrides`, {
      ...fd,
      method: "PUT",
      body: {
        roomTypeIds: [crypto.randomUUID()],
        from: "2027-03-01",
        to: "2027-03-02",
        closed: true,
      },
    });
    expect(put.status).toBe(403);
  });

  it("returns 402 when the plan has no rooms module", async () => {
    const pos = await signUp({ businessName: "Cafe Only" });
    await withTenant({ tenantId: pos.tenantId }, (tx) =>
      tx.update(schema.subscriptions).set({ planCode: "pos" }),
    );
    const res = await call(`/properties/${pos.propertyId}/rooms`, { cookie: pos.cookie });
    expect(res.status).toBe(402);
    expect(res.json.error.details.feature).toBe("rooms");
  });

  it("another tenant cannot reach this property", async () => {
    const other = await signUp();
    const res = await call(`${base}/rooms`, { cookie: other.cookie });
    expect(res.status).toBe(404);
  });

  it("writes an audit row for a change", async () => {
    const t = await as("POST", "/room-types", { code: "AUD", name: "Audited", baseRatePaisa: 1 });
    const audits = await withTenant({ tenantId: owner.tenantId }, (tx) =>
      tx.select().from(schema.auditLogs).where(eq(schema.auditLogs.entityId, t.json.id)),
    );
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ entity: "room_type", actorUserId: owner.userId });
  });
});

describe("openapi", () => {
  it("lists the rooms and rates routes", async () => {
    const { json } = await call("/openapi.json");
    expect(Object.keys(json.paths)).toEqual(
      expect.arrayContaining([
        "/api/v1/properties/{propertyId}/room-types",
        "/api/v1/properties/{propertyId}/rooms/bulk",
        "/api/v1/properties/{propertyId}/room-blocks",
        "/api/v1/properties/{propertyId}/availability",
        "/api/v1/properties/{propertyId}/rate-overrides",
        "/api/v1/properties/{propertyId}/promo-codes/validate",
      ]),
    );
  });
});
