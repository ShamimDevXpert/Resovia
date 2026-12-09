import { randomUUID } from "node:crypto";
import { addDays, todayIn } from "@resovia/core/rates";
import { and, eq, isNull } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CashboxError } from "../src/cashbox/errors";
import { openCashboxSession, reverseCashboxEntry } from "../src/cashbox/writes";
import { createDb } from "../src/client";
import {
  acceptOrder,
  addOrderItems,
  bumpItem,
  createCategory,
  createMenuItem,
  createOrder,
  createTable,
  deleteCategory,
  deleteTable,
  getKds,
  getMenu,
  getOrder,
  getPosBoard,
  getQrMenu,
  getRestaurantOverview,
  getRestaurantReport,
  listOrders,
  listOutlets,
  lookupQrTable,
  placeQrOrder,
  rejectPendingItems,
  RestaurantError,
  rotateTableQr,
  serveReadyItems,
  setOrderDiscount,
  settleOrder,
  updateMenuItem,
  updateOutlet,
  voidItem,
  voidOrder,
  type PosActor,
} from "../src/restaurant/index";
import * as s from "../src/schema/index";
import { withTenant } from "../src/with-tenant";
import { TEST_APP_URL, TEST_OWNER_URL } from "./env";

const app = createDb(TEST_APP_URL);
const owner = createDb(TEST_OWNER_URL);

const T = randomUUID();
const OTHER = randomUUID();
const WAITER = `waiter-${T}`;
const MANAGER = `rm-${T}`;
const TODAY = todayIn("Asia/Dhaka");
let propertyId = "";
let outletId = "";
let categoryId = "";
const item: Record<string, string> = {};
const table: Record<string, string> = {};
let extraCheese = "";

const manager: PosActor & { userId: string } = { tenantId: T, userId: MANAGER, canApprove: true };
const waiter: PosActor & { userId: string } = { tenantId: T, userId: WAITER, canApprove: false };

const inTenant = <R>(fn: Parameters<typeof withTenant<R>>[1], tenantId = T) =>
  withTenant({ tenantId, userId: MANAGER, propertyId }, fn, app.db);

const failure = async (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (e: unknown) => e,
  );
const expectCode = async (promise: Promise<unknown>, code: string) => {
  const err = await failure(promise);
  expect(err).toBeInstanceOf(RestaurantError);
  expect((err as RestaurantError).code).toBe(code);
  return err as RestaurantError;
};

beforeAll(async () => {
  const db = owner.db;
  for (const id of [T, OTHER])
    await db.insert(s.tenants).values({ id, name: "R", slug: `r-${id}` });
  const [p] = await db
    .insert(s.properties)
    .values({ tenantId: T, type: "hotel", name: "Lake View", slug: "main" })
    .returning();
  propertyId = p!.id;
  const roleIds = new Map(
    (await db.select().from(s.roles).where(isNull(s.roles.tenantId))).map((r) => [r.key, r.id]),
  );
  for (const [id, role, name] of [
    [WAITER, "waiter", "Sumon Waiter"],
    [MANAGER, "restaurant_manager", "Rina Manager"],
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

describe("outlets, menu and tables", () => {
  it("creates a first outlet with its cash drawer on first look", async () => {
    const outlets = await inTenant((tx) => listOutlets(tx, propertyId, manager));
    expect(outlets).toHaveLength(1);
    expect(outlets[0]).toMatchObject({
      name: "Restaurant",
      effective: { serviceChargeBps: 1000, vatBps: 1500 },
      waiterDiscountLimitBps: 1000,
    });
    outletId = outlets[0]!.id;
    const boxes = await inTenant((tx) =>
      tx.select().from(s.cashboxes).where(eq(s.cashboxes.outletId, outletId)),
    );
    expect(boxes).toHaveLength(1);
    // A second look does not add another.
    expect(await inTenant((tx) => listOutlets(tx, propertyId, manager))).toHaveLength(1);
  });

  it("builds a menu with add-ons and keeps unavailable items off the POS", async () => {
    const cat = await inTenant((tx) =>
      createCategory(tx, manager, { propertyId, outletId, name: "Mains", nameBn: "মেইন" }),
    );
    categoryId = cat.id;
    const bev = await inTenant((tx) =>
      createCategory(tx, manager, { propertyId, outletId, name: "Drinks" }),
    );
    for (const [key, name, price, cid, station] of [
      ["biryani", "Kacchi biryani", 45_000, cat.id, "kitchen"],
      ["burger", "Beef burger", 38_000, cat.id, "kitchen"],
      ["lemonade", "Mint lemonade", 15_000, bev.id, "bar"],
      ["soup", "Thai soup", 30_000, cat.id, "kitchen"],
    ] as const) {
      const row = await inTenant((tx) =>
        createMenuItem(tx, manager, {
          propertyId,
          categoryId: cid,
          name,
          pricePaisa: price,
          station,
          modifiers: key === "burger" ? [{ name: "Extra cheese", priceDeltaPaisa: 5_000 }] : [],
        }),
      );
      item[key] = row.id;
    }
    await inTenant((tx) =>
      updateMenuItem(tx, manager, { propertyId, itemId: item.soup!, isAvailable: false }),
    );
    const pos = await inTenant((tx) => getMenu(tx, propertyId, outletId));
    expect(pos.flatMap((c) => c.items.map((i) => i.name)).sort()).toEqual([
      "Beef burger",
      "Kacchi biryani",
      "Mint lemonade",
    ]);
    extraCheese = pos.flatMap((c) => c.items).find((i) => i.name === "Beef burger")!.modifiers[0]!
      .id;
    const all = await inTenant((tx) => getMenu(tx, propertyId, outletId, { all: true }));
    expect(all.flatMap((c) => c.items)).toHaveLength(4);
    await expectCode(
      inTenant((tx) => deleteCategory(tx, { propertyId, categoryId })),
      "in_use",
    );
  });

  it("creates tables with unique QR tokens and refuses duplicate names", async () => {
    for (const name of ["T1", "T2", "T3"]) {
      const row = await inTenant((tx) =>
        createTable(tx, manager, { propertyId, outletId, name, seats: 4 }),
      );
      expect(row.qrToken).toMatch(/^[A-Za-z0-9_-]{24}$/);
      table[name] = row.id;
    }
    await expectCode(
      inTenant((tx) => createTable(tx, manager, { propertyId, outletId, name: "T1" })),
      "invalid_request",
    );
    const closed = await inTenant((tx) =>
      createTable(tx, manager, {
        propertyId,
        outletId,
        name: "T8",
        status: "closed",
        area: "Beach",
      }),
    );
    table.T8 = closed.id;
  });
});

describe("dine-in orders", () => {
  let orderId = "";
  it("opens an order, sends it to the kitchen and prices it with service charge and VAT", async () => {
    const order = await inTenant((tx) =>
      createOrder(tx, waiter, {
        propertyId,
        outletId,
        type: "dine_in",
        tableId: table.T1!,
        covers: 2,
        items: [
          { menuItemId: item.biryani!, quantity: 2 },
          { menuItemId: item.burger!, quantity: 1, modifierIds: [extraCheese] },
        ],
      }),
    );
    orderId = order.id;
    expect(order.code).toMatch(/^RB-\d{4}$/);
    // 2×450 + 430 = 1,330; 10% = 133; 15% of 1,463 = 219.45 → 219.45 (21,945 paisa).
    expect(order).toMatchObject({
      status: "open",
      subtotalPaisa: 133_000,
      serviceChargePaisa: 13_300,
      vatPaisa: 21_945,
      totalPaisa: 168_245,
    });
    const board = await inTenant((tx) => getPosBoard(tx, { propertyId, outletId, hasRooms: true }));
    expect(board.tables.find((t) => t.name === "T1")).toMatchObject({
      state: "queued",
      order: { code: order.code, totalPaisa: 168_245 },
    });
    expect(board.tables.find((t) => t.name === "T2")!.state).toBe("free");
    expect(board.tables.find((t) => t.name === "T8")!.state).toBe("closed");
  });

  it("allows one live order per table, refuses closed tables and unavailable items", async () => {
    const err = await expectCode(
      inTenant((tx) =>
        createOrder(tx, waiter, {
          propertyId,
          outletId,
          type: "dine_in",
          tableId: table.T1!,
          items: [{ menuItemId: item.lemonade!, quantity: 1 }],
        }),
      ),
      "table_busy",
    );
    expect(err.details).toMatchObject({ orderId });
    await expectCode(
      inTenant((tx) =>
        createOrder(tx, waiter, {
          propertyId,
          outletId,
          type: "dine_in",
          tableId: table.T8!,
          items: [{ menuItemId: item.lemonade!, quantity: 1 }],
        }),
      ),
      "table_closed",
    );
    await expectCode(
      inTenant((tx) =>
        createOrder(tx, waiter, {
          propertyId,
          outletId,
          type: "takeaway",
          items: [{ menuItemId: item.soup!, quantity: 1 }],
        }),
      ),
      "item_unavailable",
    );
  });

  it("adds items, and moves items through the kitchen display by station", async () => {
    await inTenant((tx) =>
      addOrderItems(tx, waiter, {
        propertyId,
        orderId,
        items: [{ menuItemId: item.lemonade!, quantity: 2, note: "less ice" }],
      }),
    );
    let kds = await inTenant((tx) => getKds(tx, { propertyId, outletId, station: "kitchen" }));
    expect(kds.columns.queued).toHaveLength(1);
    expect(kds.columns.queued[0]!.items.map((i) => i.name).sort()).toEqual([
      "Beef burger",
      "Kacchi biryani",
    ]);
    const bar = await inTenant((tx) => getKds(tx, { propertyId, outletId, station: "bar" }));
    expect(bar.columns.queued[0]!.items).toMatchObject([
      { name: "Mint lemonade", note: "less ice" },
    ]);

    const biryani = kds.columns.queued[0]!.items.find((i) => i.name === "Kacchi biryani")!;
    await inTenant((tx) => bumpItem(tx, manager, { propertyId, itemId: biryani.id }));
    kds = await inTenant((tx) => getKds(tx, { propertyId, outletId, station: "all" }));
    expect(kds.columns.preparing[0]!.items.map((i) => i.name)).toEqual(["Kacchi biryani"]);
    await expectCode(
      inTenant((tx) =>
        bumpItem(tx, manager, { propertyId, itemId: biryani.id, expectedVersion: 1 }),
      ),
      "stale_version",
    );
    // preparing → ready → back to preparing → ready
    await inTenant((tx) => bumpItem(tx, manager, { propertyId, itemId: biryani.id }));
    await inTenant((tx) =>
      bumpItem(tx, manager, { propertyId, itemId: biryani.id, direction: "back" }),
    );
    await inTenant((tx) => bumpItem(tx, manager, { propertyId, itemId: biryani.id }));
    const view = await inTenant((tx) => getOrder(tx, propertyId, orderId));
    expect(view).toMatchObject({ state: "preparing", readyCount: 1 });
    const served = await inTenant((tx) => serveReadyItems(tx, waiter, { propertyId, orderId }));
    expect(served.served).toBe(1);
  });

  it("lets a waiter void only with a manager, and caps waiter discounts", async () => {
    const view = (await inTenant((tx) => getOrder(tx, propertyId, orderId)))!;
    const lemonade = view.items.find((i) => i.name === "Mint lemonade")!;
    await expectCode(
      inTenant((tx) =>
        voidItem(tx, waiter, { propertyId, itemId: lemonade.id, reason: "Guest changed mind" }),
      ),
      "approval_required",
    );
    const voided = await inTenant((tx) =>
      voidItem(tx, waiter, {
        propertyId,
        itemId: lemonade.id,
        reason: "Guest changed mind",
        approvedBy: MANAGER,
      }),
    );
    expect(voided.after).toMatchObject({ kdsStatus: "void", voidApprovedBy: MANAGER });
    expect(voided.order.subtotalPaisa).toBe(133_000);

    await expectCode(
      inTenant((tx) =>
        setOrderDiscount(tx, waiter, {
          propertyId,
          orderId,
          discount: { kind: "percent", bps: 1500 },
          reason: "Regular",
        }),
      ),
      "approval_required",
    );
    await expectCode(
      inTenant((tx) =>
        setOrderDiscount(tx, waiter, {
          propertyId,
          orderId,
          discount: { kind: "percent", bps: 500 },
        }),
      ),
      "invalid_request",
    );
    const ok = await inTenant((tx) =>
      setOrderDiscount(tx, waiter, {
        propertyId,
        orderId,
        discount: { kind: "percent", bps: 1000 },
        reason: "Regular guest",
      }),
    );
    // 10% of 1,330 = 133 off; net 1,197; SC 119.70; VAT 15% of 1,316.70 = 197.505 → 197.51.
    expect(ok.after).toMatchObject({
      discountPaisa: 13_300,
      serviceChargePaisa: 11_970,
      vatPaisa: 19_751,
      totalPaisa: 151_421,
      discountApprovedBy: null,
    });
  });

  it("needs an open restaurant cashbox to take cash, then posts the sale to it", async () => {
    const err = await failure(
      inTenant((tx) => settleOrder(tx, waiter, { propertyId, orderId, method: "cash" })),
    );
    expect(err).toBeInstanceOf(CashboxError);
    expect((err as CashboxError).code).toBe("cashbox_not_open");

    const [box] = await inTenant((tx) =>
      tx.select().from(s.cashboxes).where(eq(s.cashboxes.outletId, outletId)),
    );
    await inTenant((tx) =>
      openCashboxSession(tx, { propertyId, cashboxId: box!.id, floatPaisa: 200_000 }, manager),
    );
    const paid = await inTenant((tx) =>
      settleOrder(tx, waiter, { propertyId, orderId, method: "cash" }),
    );
    // ৳1,514.21 rounds to ৳1,514.
    expect(paid).toMatchObject({
      status: "settled",
      settleMethod: "cash",
      paidPaisa: 151_400,
      roundingPaisa: -21,
    });
    const [entry] = await inTenant((tx) =>
      tx.select().from(s.cashboxEntries).where(eq(s.cashboxEntries.id, paid.cashboxEntryId!)),
    );
    expect(entry).toMatchObject({
      category: "restaurant_sales",
      direction: "in",
      amountPaisa: 151_400,
      sourceType: "pos_order",
      sourceId: orderId,
      cashboxId: box!.id,
    });
    // The sale stays with the paid order: it cannot be reversed in the Cashbox.
    const reversal = await failure(
      inTenant((tx) =>
        reverseCashboxEntry(tx, { propertyId, entryId: entry!.id, note: "oops" }, manager),
      ),
    );
    expect((reversal as CashboxError).code).toBe("not_reversible");
    await expectCode(
      inTenant((tx) => settleOrder(tx, waiter, { propertyId, orderId, method: "card" })),
      "transition_refused",
    );
    const board = await inTenant((tx) => getPosBoard(tx, { propertyId, outletId, hasRooms: true }));
    expect(board.tables.find((t) => t.name === "T1")!.state).toBe("free");
  });

  it("voids a whole order with a manager once the kitchen has it", async () => {
    const order = await inTenant((tx) =>
      createOrder(tx, waiter, {
        propertyId,
        outletId,
        type: "takeaway",
        guestName: "Walk-in",
        items: [{ menuItemId: item.burger!, quantity: 1 }],
      }),
    );
    await expectCode(
      inTenant((tx) => voidOrder(tx, waiter, { propertyId, orderId: order.id, reason: "Left" })),
      "approval_required",
    );
    const res = await inTenant((tx) =>
      voidOrder(tx, manager, { propertyId, orderId: order.id, reason: "Guest left" }),
    );
    expect(res.after).toMatchObject({ status: "void", totalPaisa: order.totalPaisa });
  });

  it("refuses a room settlement for dine-in at the database too", async () => {
    const err = await failure(
      inTenant((tx) =>
        tx.update(s.posOrders).set({ settleMethod: "room" }).where(eq(s.posOrders.id, orderId)),
      ),
    );
    expect(String((err as Error)?.cause ?? err)).toMatch(
      /pos_orders_(room_settle|settled|cash)_ck/,
    );
  });
});

describe("room service", () => {
  let bookingId = "";
  let roomId = "";
  beforeAll(async () => {
    const db = owner.db;
    const [type] = await db
      .insert(s.roomTypes)
      .values({ tenantId: T, propertyId, code: "DLX", name: "Deluxe", baseRatePaisa: 500_000 })
      .returning();
    const [room] = await db
      .insert(s.rooms)
      .values({ tenantId: T, propertyId, roomTypeId: type!.id, number: "108", floor: 1 })
      .returning();
    roomId = room!.id;
    const [g] = await db
      .insert(s.guests)
      .values({ tenantId: T, fullName: "Nusrat Jahan", phone: "+8801711000001" })
      .returning();
    const [b] = await db
      .insert(s.bookings)
      .values({
        tenantId: T,
        propertyId,
        code: "BK-7001",
        guestId: g!.id,
        source: "phone",
        status: "checked_in",
        checkIn: addDays(TODAY, -1),
        checkOut: addDays(TODAY, 1),
        createdBy: MANAGER,
      })
      .returning();
    bookingId = b!.id;
    await db.insert(s.bookingRooms).values({
      tenantId: T,
      propertyId,
      bookingId,
      roomTypeId: type!.id,
      roomId,
      checkIn: addDays(TODAY, -1),
      checkOut: addDays(TODAY, 1),
      nightlyRates: [500_000, 500_000],
    });
  });

  it("posts room service to the in-house guest's folio with the order's taxes", async () => {
    const order = await inTenant((tx) =>
      createOrder(tx, waiter, {
        propertyId,
        outletId,
        type: "room_service",
        bookingId,
        roomId,
        items: [{ menuItemId: item.biryani!, quantity: 1 }],
      }),
    );
    expect(order.guestName).toBe("Nusrat Jahan");
    const board = await inTenant((tx) => getPosBoard(tx, { propertyId, outletId, hasRooms: true }));
    expect(board.inHouse).toMatchObject([{ roomNumber: "108", guestName: "Nusrat Jahan" }]);
    await expectCode(
      inTenant((tx) =>
        createOrder(tx, waiter, {
          propertyId,
          outletId,
          type: "dine_in",
          tableId: table.T2!,
          items: [{ menuItemId: item.biryani!, quantity: 1 }],
        }).then((o) => settleOrder(tx, waiter, { propertyId, orderId: o.id, method: "room" })),
      ),
      "invalid_request",
    );
    const paid = await inTenant((tx) =>
      settleOrder(tx, waiter, { propertyId, orderId: order.id, method: "room" }),
    );
    expect(paid).toMatchObject({
      settleMethod: "room",
      paidPaisa: order.totalPaisa,
      roundingPaisa: 0,
    });
    const [line] = await inTenant((tx) =>
      tx.select().from(s.folioLines).where(eq(s.folioLines.id, paid.folioLineId!)),
    );
    expect(line).toMatchObject({
      kind: "extra",
      amountPaisa: 45_000,
      serviceChargePaisa: 4_500,
      vatPaisa: 7_425,
      totalPaisa: 56_925,
    });
    expect(line!.description).toContain(order.code);
  });

  it("refuses room service for a guest who is not checked in", async () => {
    await owner.db
      .update(s.bookings)
      .set({ status: "checked_out" })
      .where(eq(s.bookings.id, bookingId));
    await expectCode(
      inTenant((tx) =>
        createOrder(tx, waiter, {
          propertyId,
          outletId,
          type: "room_service",
          bookingId,
          roomId,
          items: [{ menuItemId: item.biryani!, quantity: 1 }],
        }),
      ),
      "not_in_house",
    );
  });
});

describe("QR ordering", () => {
  let token = "";
  it("finds the table by token without a tenant and shows its menu", async () => {
    const [row] = await inTenant((tx) =>
      tx.select().from(s.restaurantTables).where(eq(s.restaurantTables.id, table.T3!)),
    );
    token = row!.qrToken;
    expect(await lookupQrTable("not-a-token", app.db)).toBeNull();
    const found = await lookupQrTable(token, app.db);
    expect(found).toMatchObject({ tenantId: T, propertyId, outletId, tableId: table.T3 });
    const menu = await withTenant({ tenantId: T }, (tx) => getQrMenu(tx, found!), app.db);
    expect(menu).toMatchObject({ table: { name: "T3" }, ordering: true, order: null });
    expect(menu.menu.length).toBeGreaterThan(0);
  });

  it("holds a guest's order as Needs approval until a waiter accepts it", async () => {
    const found = (await lookupQrTable(token, app.db))!;
    const order = await withTenant(
      { tenantId: T },
      (tx) =>
        placeQrOrder(tx, found, {
          items: [{ menuItemId: item.lemonade!, quantity: 2 }],
          guestName: "Table 3",
        }),
      app.db,
    );
    expect(order).toMatchObject({ status: "needs_approval", source: "qr", openedBy: null });
    // Nothing reaches the kitchen yet, and the totals wait too.
    expect(order.totalPaisa).toBe(0);
    let kds = await inTenant((tx) => getKds(tx, { propertyId, outletId, station: "bar" }));
    expect(kds.columns.queued.find((t) => t.orderId === order.id)).toBeUndefined();
    const board = await inTenant((tx) =>
      getPosBoard(tx, { propertyId, outletId, hasRooms: false }),
    );
    expect(board.tables.find((t) => t.name === "T3")!.state).toBe("needs_approval");
    await expectCode(
      inTenant((tx) => settleOrder(tx, waiter, { propertyId, orderId: order.id, method: "card" })),
      "awaiting_approval",
    );

    const accepted = await inTenant((tx) =>
      acceptOrder(tx, waiter, { propertyId, orderId: order.id }),
    );
    expect(accepted.order).toMatchObject({ status: "open", acceptedBy: WAITER });
    expect(accepted.order.subtotalPaisa).toBe(30_000);
    kds = await inTenant((tx) => getKds(tx, { propertyId, outletId, station: "bar" }));
    expect(kds.columns.queued.find((t) => t.orderId === order.id)).toBeDefined();

    // More from the phone joins the same order and waits again; the waiter turns it down.
    await withTenant(
      { tenantId: T },
      (tx) => placeQrOrder(tx, found, { items: [{ menuItemId: item.burger!, quantity: 1 }] }),
      app.db,
    );
    const pending = (await inTenant((tx) => getOrder(tx, propertyId, order.id)))!;
    expect(pending).toMatchObject({ status: "open", state: "needs_approval", pendingCount: 1 });
    const rejected = await inTenant((tx) =>
      rejectPendingItems(tx, waiter, { propertyId, orderId: order.id, reason: "Out of buns" }),
    );
    expect(rejected).toMatchObject({ status: "open", subtotalPaisa: 30_000 });
    // A void of the unsent burger needed nobody; the accepted lemonade would.
    const lemonade = pending.items.find((i) => i.name === "Mint lemonade")!;
    await expectCode(
      inTenant((tx) => voidItem(tx, waiter, { propertyId, itemId: lemonade.id, reason: "x" })),
      "approval_required",
    );
  });

  it("stops taking QR orders when the outlet turns it off", async () => {
    await inTenant((tx) => updateOutlet(tx, propertyId, outletId, { qrOrdering: false }));
    const found = (await lookupQrTable(token, app.db))!;
    await expectCode(
      withTenant(
        { tenantId: T },
        (tx) => placeQrOrder(tx, found, { items: [{ menuItemId: item.burger!, quantity: 1 }] }),
        app.db,
      ),
      "qr_disabled",
    );
    const menu = await withTenant({ tenantId: T }, (tx) => getQrMenu(tx, found), app.db);
    expect(menu).toMatchObject({ ordering: false, menu: [] });
    await inTenant((tx) => updateOutlet(tx, propertyId, outletId, { qrOrdering: true }));
  });

  it("kills an old printed code when the token is rotated", async () => {
    const after = await inTenant((tx) => rotateTableQr(tx, { propertyId, tableId: table.T3! }));
    expect(after.qrToken).not.toBe(token);
    expect(await lookupQrTable(token, app.db)).toBeNull();
  });
});

describe("lists, reports and isolation", () => {
  it("lists orders by status and search", async () => {
    const live = await inTenant((tx) => listOrders(tx, { propertyId, outletId, status: "live" }));
    expect(live.items.every((o) => o.status === "open" || o.status === "needs_approval")).toBe(
      true,
    );
    const paid = await inTenant((tx) =>
      listOrders(tx, { propertyId, outletId, status: "settled", date: TODAY }),
    );
    expect(paid.total).toBe(2);
    const t1 = await inTenant((tx) => listOrders(tx, { propertyId, outletId, q: "T1" }));
    expect(t1.items.map((o) => o.table?.name)).toEqual(["T1"]);
  });

  it("reports today's sales by type and method, top items and voids", async () => {
    const r = await inTenant((tx) =>
      getRestaurantReport(tx, { propertyId, outletId, from: TODAY, to: TODAY }),
    );
    expect(r.orders).toBe(2);
    expect(r.sales).toBe(151_400 + 56_925);
    expect(r.byMethod.sort((a, b) => a.method.localeCompare(b.method))).toEqual([
      { method: "cash", orders: 1, amount: 151_400 },
      { method: "room", orders: 1, amount: 56_925 },
    ]);
    expect(r.topItems[0]).toMatchObject({ name: "Kacchi biryani", quantity: 3 });
    expect(r.voids.orders).toBe(1);
    expect(r.voids.items).toBeGreaterThanOrEqual(1);
    expect(r.byDay).toEqual([{ date: TODAY, orders: 2, sales: 208_325 }]);
    const overview = await inTenant((tx) => getRestaurantOverview(tx, { propertyId, outletId }));
    expect(overview.today.sales).toBe(208_325);
    expect(overview.live.openOrders).toBeGreaterThanOrEqual(1);
  });

  it("keeps another tenant out of the outlet's orders and menu", async () => {
    const theirs = await withTenant(
      { tenantId: OTHER },
      (tx) => tx.select().from(s.posOrders),
      app.db,
    );
    expect(theirs).toEqual([]);
    const menu = await withTenant(
      { tenantId: OTHER },
      (tx) => tx.select().from(s.menuItems),
      app.db,
    );
    expect(menu).toEqual([]);
    await expectCode(
      withTenant({ tenantId: OTHER }, (tx) => getMenu(tx, propertyId, outletId), app.db),
      "not_found",
    );
  });

  it("refuses to delete a table with orders but deletes an unused one", async () => {
    await expectCode(
      inTenant((tx) => deleteTable(tx, { propertyId, tableId: table.T1! })),
      "in_use",
    );
    const spare = await inTenant((tx) =>
      createTable(tx, manager, { propertyId, outletId, name: "T9" }),
    );
    await inTenant((tx) => deleteTable(tx, { propertyId, tableId: spare.id }));
    const left = await inTenant((tx) =>
      tx
        .select()
        .from(s.restaurantTables)
        .where(and(eq(s.restaurantTables.outletId, outletId), eq(s.restaurantTables.name, "T9"))),
    );
    expect(left).toEqual([]);
  });
});
