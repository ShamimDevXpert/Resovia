import { beforeAll, describe, expect, it } from "vitest";
import { call, signUp, unique, type Session } from "./helpers";

type Member = Session & { email: string };
let owner: Member;
let waiter: Member;
let cook: Member;
let rm: Member;
let base = "";
let outletId = "";
let tableId = "";
let qrToken = "";
const items: Record<string, string> = {};

const as = (who: Member, method: string, path: string, body?: unknown, key?: string) =>
  call(`${base}${path}`, {
    method,
    cookie: who.cookie,
    body,
    headers: {
      "x-tenant-id": owner.tenantId,
      ...(key ? { "idempotency-key": key } : {}),
    },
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
  return { ...member, tenantId: owner.tenantId, propertyId: owner.propertyId };
};

beforeAll(async () => {
  owner = await signUp({ businessName: "Restaurant Test Hotel" });
  base = `/properties/${owner.propertyId}`;
  // A hotel goes on Business, which includes Restaurant & bar.
  const typed = await call(`${base}/onboarding`, {
    method: "PATCH",
    cookie: owner.cookie,
    body: { step: "type", type: "hotel" },
  });
  expect(typed.json.suggestedPlan).toBe("business");
  waiter = await join("waiter");
  cook = await join("kitchen");
  rm = await join("restaurant_manager");
});

describe("restaurant API", () => {
  it("needs a session and the plan; starter tenants are locked out", async () => {
    expect((await call(`${base}/restaurant/outlets`)).status).toBe(401);
    const starter = await signUp({ businessName: "Small Guesthouse" });
    const locked = await call(`/properties/${starter.propertyId}/restaurant/outlets`, {
      cookie: starter.cookie,
    });
    expect(locked.status).toBe(402);
  });

  it("creates the first outlet, and only managers build the menu and tables", async () => {
    const outlets = await as(waiter, "GET", "/restaurant/outlets");
    expect(outlets.status).toBe(200);
    expect(outlets.json).toHaveLength(1);
    outletId = outlets.json[0].id;
    const o = `/restaurant/outlets/${outletId}`;

    expect((await as(waiter, "POST", `${o}/categories`, { name: "Mains" })).status).toBe(403);
    const cat = await as(rm, "POST", `${o}/categories`, { name: "Mains", nameBn: "প্রধান খাবার" });
    expect(cat.status).toBe(201);
    for (const [key, name, price, station] of [
      ["biryani", "Kacchi biryani", 45_000, "kitchen"],
      ["tea", "Milk tea", 4_000, "bar"],
    ] as const) {
      const res = await as(rm, "POST", "/restaurant/menu-items", {
        categoryId: cat.json.id,
        name,
        pricePaisa: price,
        station,
      });
      expect(res.status).toBe(201);
      items[key] = res.json.id;
    }
    const table = await as(rm, "POST", `${o}/tables`, { name: "T1", seats: 2 });
    expect(table.status).toBe(201);
    tableId = table.json.id;
    const tables = await as(waiter, "GET", `${o}/tables`);
    qrToken = tables.json[0].qrToken;
    expect(qrToken).toMatch(/^[A-Za-z0-9_-]{24}$/);
  });

  it("takes a dine-in order from a waiter and shows it on the POS and the kitchen display", async () => {
    const o = `/restaurant/outlets/${outletId}`;
    expect(
      (
        await as(cook, "POST", `${o}/orders`, {
          type: "dine_in",
          tableId,
          items: [{ menuItemId: items.biryani, quantity: 1 }],
        })
      ).status,
    ).toBe(403);
    const created = await as(
      waiter,
      "POST",
      `${o}/orders`,
      {
        type: "dine_in",
        tableId,
        covers: 2,
        items: [
          { menuItemId: items.biryani, quantity: 2 },
          { menuItemId: items.tea, quantity: 2 },
        ],
      },
      "rb-create-1",
    );
    expect(created.status).toBe(201);
    // 900 + 80 = 980; +10% = 98; +15% VAT on 1,078 = 161.70.
    expect(created.json).toMatchObject({ status: "open", totalPaisa: 123_970 });
    expect(created.json.code).toMatch(/^RB-\d{4}$/);
    const replay = await as(
      waiter,
      "POST",
      `${o}/orders`,
      {
        type: "dine_in",
        tableId,
        covers: 2,
        items: [
          { menuItemId: items.biryani, quantity: 2 },
          { menuItemId: items.tea, quantity: 2 },
        ],
      },
      "rb-create-1",
    );
    expect(replay.json.id).toBe(created.json.id);

    const busy = await as(waiter, "POST", `${o}/orders`, {
      type: "dine_in",
      tableId,
      items: [{ menuItemId: items.tea, quantity: 1 }],
    });
    expect(busy.status).toBe(409);
    expect(busy.json.error).toMatchObject({
      code: "table_busy",
      details: { orderId: created.json.id },
    });

    const pos = await as(waiter, "GET", `${o}/pos`);
    expect(pos.json.tables[0]).toMatchObject({ name: "T1", state: "queued" });
    expect(pos.json.hasRooms).toBe(true);

    const kds = await as(cook, "GET", `${o}/kds?station=kitchen`);
    expect(kds.status).toBe(200);
    const ticket = kds.json.columns.queued[0];
    expect(ticket).toMatchObject({ code: created.json.code, table: "T1" });
    expect(ticket.items.map((i: { name: string }) => i.name)).toEqual(["Kacchi biryani"]);
    const bumped = await as(cook, "POST", `/restaurant/items/${ticket.items[0].id}/bump`, {});
    expect(bumped.json.kdsStatus).toBe("preparing");
    expect((await as(owner, "GET", `${o}/pos`)).json.tables[0].state).toBe("preparing");
  });

  it("asks for a manager's PIN when a waiter voids what the kitchen has seen", async () => {
    const order = (await as(waiter, "GET", `/restaurant/outlets/${outletId}/pos`)).json.orders[0];
    const tea = order.items.find((i: { name: string }) => i.name === "Milk tea");
    const refused = await as(waiter, "POST", `/restaurant/items/${tea.id}/void`, {
      reason: "Cold",
    });
    expect(refused.status).toBe(403);
    expect(refused.json.error.code).toBe("approval_required");

    expect((await as(rm, "PUT", "/cashbox/approval-pin", { pin: "4321" })).status).toBe(200);
    const approvers = await as(waiter, "GET", "/restaurant/approvers");
    expect(approvers.json.map((a: { userId: string }) => a.userId)).toContain(rm.userId);
    const wrong = await as(waiter, "POST", `/restaurant/items/${tea.id}/void`, {
      reason: "Cold",
      approval: { approverUserId: rm.userId, pin: "0000" },
    });
    expect(wrong.json.error.code).toBe("pin_invalid");
    const ok = await as(waiter, "POST", `/restaurant/items/${tea.id}/void`, {
      reason: "Cold",
      approval: { approverUserId: rm.userId, pin: "4321" },
    });
    expect(ok.status).toBe(200);
    expect(ok.json.totalPaisa).toBe(113_850);

    const big = await as(waiter, "POST", `/restaurant/orders/${order.id}/discount`, {
      discount: { kind: "percent", bps: 2000 },
      reason: "Birthday",
    });
    expect(big.json.error.code).toBe("approval_required");
  });

  it("takes cash only into an open restaurant drawer", async () => {
    const order = (await as(waiter, "GET", `/restaurant/outlets/${outletId}/pos`)).json.orders[0];
    const closed = await as(waiter, "POST", `/restaurant/orders/${order.id}/settle`, {
      method: "cash",
    });
    expect(closed.status).toBe(409);
    expect(closed.json.error.code).toBe("cashbox_not_open");

    const today = await as(rm, "GET", "/cashbox/today");
    const drawer = today.json.cashboxes.find((b: { kind: string }) => b.kind === "restaurant");
    expect(
      (await as(rm, "POST", `/cashbox/${drawer.id}/open`, { floatPaisa: 100_000 })).status,
    ).toBe(201);
    const paid = await as(waiter, "POST", `/restaurant/orders/${order.id}/settle`, {
      method: "cash",
    });
    expect(paid.status).toBe(200);
    expect(paid.json).toMatchObject({ status: "settled", paidPaisa: 113_900, roundingPaisa: 50 });
    const moves = await as(rm, "GET", `/cashbox/today?cashboxId=${drawer.id}`);
    expect(JSON.stringify(moves.json)).toContain("restaurant_sales");
  });

  it("lets a guest order from the table's QR page, held until a waiter accepts", async () => {
    const menu = await call(`/public/qr/${qrToken}`);
    expect(menu.status).toBe(200);
    expect(menu.json).toMatchObject({ table: { name: "T1" }, ordering: true, order: null });
    expect((await call(`/public/qr/${"x".repeat(24)}`)).status).toBe(404);

    const placed = await call(`/public/qr/${qrToken}/orders`, {
      method: "POST",
      body: { items: [{ menuItemId: items.tea, quantity: 2 }], guestName: "Rafi" },
    });
    expect(placed.status).toBe(201);
    expect(placed.json.status).toBe("needs_approval");

    const pos = await as(waiter, "GET", `/restaurant/outlets/${outletId}/pos`);
    expect(pos.json.tables[0].state).toBe("needs_approval");
    const orderId = pos.json.tables[0].order.id;
    const accepted = await as(waiter, "POST", `/restaurant/orders/${orderId}/accept`);
    expect(accepted.status).toBe(200);
    expect(accepted.json.status).toBe("open");
    const kds = await as(cook, "GET", `/restaurant/outlets/${outletId}/kds?station=bar`);
    expect(kds.json.columns.queued.map((t: { orderId: string }) => t.orderId)).toContain(orderId);
  });

  it("reports the day's sales and lists orders", async () => {
    const today = new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 10);
    const report = await as(
      rm,
      "GET",
      `/restaurant/outlets/${outletId}/reports?from=${today}&to=${today}`,
    );
    expect(report.status).toBe(200);
    expect(report.json).toMatchObject({ orders: 1, sales: 113_900 });
    expect(report.json.voids.items).toBe(1);
    const list = await as(waiter, "GET", `/restaurant/outlets/${outletId}/orders?status=settled`);
    expect(list.json.total).toBe(1);
    expect((await as(waiter, "GET", `/restaurant/outlets/${outletId}/overview`)).status).toBe(200);
  });
});

describe("standalone restaurant on the POS plan", () => {
  let cafe: Member;
  let cafeBase = "";
  beforeAll(async () => {
    cafe = await signUp({ businessName: "Dhaka Grill House" });
    cafeBase = `/properties/${cafe.propertyId}`;
    const typed = await call(`${cafeBase}/onboarding`, {
      method: "PATCH",
      cookie: cafe.cookie,
      body: { step: "type", type: "restaurant" },
    });
    expect(typed.json.suggestedPlan).toBe("pos");
  });

  it("gets Restaurant & bar but no hotel modules, and no room service", async () => {
    expect((await call(`${cafeBase}/bookings`, { cookie: cafe.cookie })).status).toBe(402);
    expect((await call(`${cafeBase}/housekeeping/tasks`, { cookie: cafe.cookie })).status).toBe(
      402,
    );
    const outlets = await call(`${cafeBase}/restaurant/outlets`, { cookie: cafe.cookie });
    expect(outlets.status).toBe(200);
    const outlet = outlets.json[0];
    const pos = await call(`${cafeBase}/restaurant/outlets/${outlet.id}/pos`, {
      cookie: cafe.cookie,
    });
    expect(pos.json).toMatchObject({ hasRooms: false, inHouse: [] });
    const room = await call(`${cafeBase}/restaurant/outlets/${outlet.id}/orders`, {
      method: "POST",
      cookie: cafe.cookie,
      body: {
        type: "room_service",
        bookingId: crypto.randomUUID(),
        roomId: crypto.randomUUID(),
        items: [{ menuItemId: crypto.randomUUID(), quantity: 1 }],
      },
    });
    expect(room.status).toBe(422);
    expect(room.json.error.code).toBe("room_service_unavailable");
    // Its cash goes to the outlet's own drawer; there is no front desk drawer.
    const today = await call(`${cafeBase}/cashbox/today`, { cookie: cafe.cookie });
    expect(today.json.cashboxes.map((b: { kind: string }) => b.kind)).toEqual(["restaurant"]);
  });
});
