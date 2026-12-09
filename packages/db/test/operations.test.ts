import { randomUUID } from "node:crypto";
import { addDays, todayIn } from "@resovia/core/rates";
import { and, eq, isNull } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CashboxError } from "../src/cashbox/errors";
import { openCashboxSession, reverseCashboxEntry, setupCashboxes } from "../src/cashbox/writes";
import { createDb } from "../src/client";
import { checkIn } from "../src/folios/front-desk";
import {
  adjustStock,
  attachExpenseReceipt,
  cancelPurchaseOrder,
  createExpense,
  createMealPlan,
  createPurchaseOrder,
  createServiceItem,
  createStockItem,
  createSupplier,
  getMealCount,
  getProfitAndLoss,
  getPurchaseOrder,
  getStockItem,
  issueStock,
  listExpenseCategories,
  listExpenses,
  listMealPlans,
  listStockItems,
  listStockMoves,
  lowStockCount,
  OpsError,
  receivePurchaseOrder,
  reverseStockMove,
  sellService,
  setBookingMealPlan,
  updateMealPlan,
  voidExpense,
  voidServiceOrder,
  type OpsActor,
} from "../src/operations/index";
import * as s from "../src/schema/index";
import { withTenant } from "../src/with-tenant";
import { TEST_APP_URL, TEST_OWNER_URL } from "./env";

const app = createDb(TEST_APP_URL);
const owner = createDb(TEST_OWNER_URL);

const T = randomUUID();
const OTHER = randomUUID();
const MANAGER = `mgr-${T}`;
const TODAY = todayIn("Asia/Dhaka");
const actor: OpsActor = { tenantId: T, userId: MANAGER };
let propertyId = "";
let frontDeskId = "";

const inTenant = <R>(fn: Parameters<typeof withTenant<R>>[1], tenantId = T) =>
  withTenant({ tenantId, userId: MANAGER, propertyId }, fn, app.db);

const expectCode = async (promise: Promise<unknown>, code: string) => {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(OpsError);
  expect((err as OpsError).code).toBe(code);
  return err as OpsError;
};

beforeAll(async () => {
  const db = owner.db;
  for (const id of [T, OTHER])
    await db.insert(s.tenants).values({ id, name: "O", slug: `o-${id}` });
  const [p] = await db
    .insert(s.properties)
    .values({ tenantId: T, type: "hotel", name: "Hill View", slug: "main" })
    .returning();
  propertyId = p!.id;
  const roleIds = new Map(
    (await db.select().from(s.roles).where(isNull(s.roles.tenantId))).map((r) => [r.key, r.id]),
  );
  await db.insert(s.user).values({ id: MANAGER, name: "Mita Manager", email: `${MANAGER}@t.test` });
  await db
    .insert(s.memberships)
    .values({ tenantId: T, userId: MANAGER, roleId: roleIds.get("manager")! });
  await inTenant((tx) => setupCashboxes(tx, propertyId, actor));
  const [box] = await inTenant((tx) =>
    tx
      .select()
      .from(s.cashboxes)
      .where(and(eq(s.cashboxes.propertyId, propertyId), eq(s.cashboxes.kind, "front_desk"))),
  );
  frontDeskId = box!.id;
});

afterAll(async () => {
  await owner.db.delete(s.tenants).where(eq(s.tenants.id, T));
  await owner.db.delete(s.tenants).where(eq(s.tenants.id, OTHER));
  await app.close();
  await owner.close();
});

describe("inventory", () => {
  let supplierId = "";
  const item: Record<string, string> = {};

  it("adds suppliers and items with opening stock at a cost", async () => {
    const sup = await inTenant((tx) =>
      createSupplier(tx, actor, { propertyId, name: "Karwan Bazar Traders", phone: "01711000000" }),
    );
    supplierId = sup.id;
    await expectCode(
      inTenant((tx) => createSupplier(tx, actor, { propertyId, name: "karwan bazar traders" })),
      "duplicate",
    );
    const rice = await inTenant((tx) =>
      createStockItem(tx, actor, {
        propertyId,
        name: "Miniket rice",
        unit: "kg",
        category: "Dry store",
        reorderLevelMilli: 20_000,
        openingMilli: 50_000,
        openingUnitCostPaisa: 7_000,
      }),
    );
    item.rice = rice.id;
    expect(rice).toMatchObject({
      onHandMilli: 50_000,
      avgCostPaisa: 7_000,
      valuePaisa: 350_000,
      level: "ok",
    });
    const soap = await inTenant((tx) =>
      createStockItem(tx, actor, {
        propertyId,
        name: "Guest soap",
        unit: "pcs",
        reorderLevelMilli: 100_000,
      }),
    );
    item.soap = soap.id;
    expect(soap.level).toBe("out");
  });

  it("issues to the kitchen at average cost and refuses to go below zero", async () => {
    const res = await inTenant((tx) =>
      issueStock(tx, actor, {
        propertyId,
        department: "kitchen",
        lines: [{ itemId: item.rice!, quantityMilli: 12_500 }],
      }),
    );
    expect(res.valuePaisa).toBe(87_500);
    const rice = await inTenant((tx) => getStockItem(tx, propertyId, item.rice!));
    expect(rice.onHandMilli).toBe(37_500);
    await expectCode(
      inTenant((tx) =>
        issueStock(tx, actor, {
          propertyId,
          department: "housekeeping",
          lines: [{ itemId: item.soap!, quantityMilli: 1_000 }],
        }),
      ),
      "insufficient_stock",
    );
  });

  it("receives a purchase order in parts and moves the average cost", async () => {
    const po = await inTenant((tx) =>
      createPurchaseOrder(tx, actor, {
        propertyId,
        supplierId,
        lines: [
          { itemId: item.rice!, quantityMilli: 25_000, unitCostPaisa: 7_600 },
          { itemId: item.soap!, quantityMilli: 200_000, unitCostPaisa: 1_500 },
        ],
      }),
    );
    expect(po).toMatchObject({ code: "PO-0001", status: "draft", totalPaisa: 190_000 + 300_000 });
    const riceLine = po.lines.find((l) => l.item.id === item.rice)!;
    const soapLine = po.lines.find((l) => l.item.id === item.soap)!;
    await expectCode(
      inTenant((tx) =>
        receivePurchaseOrder(tx, actor, {
          propertyId,
          poId: po.id,
          lines: [{ lineId: riceLine.id, quantityMilli: 30_000 }],
        }),
      ),
      "invalid_request",
    );
    const part = await inTenant((tx) =>
      receivePurchaseOrder(tx, actor, {
        propertyId,
        poId: po.id,
        lines: [{ lineId: riceLine.id, quantityMilli: 25_000 }],
      }),
    );
    expect(part.status).toBe("partially_received");
    expect(part.receivedValuePaisa).toBe(190_000);
    const rice = await inTenant((tx) => getStockItem(tx, propertyId, item.rice!));
    // (37.5 kg × ৳70 + 25 kg × ৳76) / 62.5 kg = ৳72.40
    expect(rice).toMatchObject({ onHandMilli: 62_500, avgCostPaisa: 7_240 });
    await expectCode(
      inTenant((tx) =>
        cancelPurchaseOrder(tx, actor, { propertyId, poId: po.id, reason: "Changed mind" }),
      ),
      "transition_refused",
    );
    const full = await inTenant((tx) =>
      receivePurchaseOrder(tx, actor, {
        propertyId,
        poId: po.id,
        lines: [{ lineId: soapLine.id, quantityMilli: 200_000, unitCostPaisa: 1_400 }],
      }),
    );
    expect(full.status).toBe("received");
    // The delivery note's price wins.
    expect(full.totalPaisa).toBe(190_000 + 280_000);
    const soap = await inTenant((tx) => getStockItem(tx, propertyId, item.soap!));
    expect(soap).toMatchObject({
      onHandMilli: 200_000,
      avgCostPaisa: 1_400,
      defaultSupplierId: supplierId,
    });
  });

  it("counts stock, records waste and reverses a receipt off its order", async () => {
    const counted = await inTenant((tx) =>
      adjustStock(tx, actor, {
        propertyId,
        itemId: item.rice!,
        mode: "set",
        quantityMilli: 61_000,
        reason: "count",
      }),
    );
    expect(counted).toMatchObject({ deltaMilli: -1_500, balanceMilli: 61_000 });
    await expectCode(
      inTenant((tx) =>
        adjustStock(tx, actor, {
          propertyId,
          itemId: item.rice!,
          mode: "set",
          quantityMilli: 61_000,
          reason: "count",
        }),
      ),
      "invalid_request",
    );
    const moves = await inTenant((tx) => listStockMoves(tx, propertyId, { itemId: item.soap! }));
    const receipt = moves.items.find((m) => m.kind === "purchase")!;
    await inTenant((tx) =>
      reverseStockMove(tx, actor, { propertyId, moveId: receipt.id, note: "Wrong box" }),
    );
    await expectCode(
      inTenant((tx) =>
        reverseStockMove(tx, actor, { propertyId, moveId: receipt.id, note: "Again" }),
      ),
      "already_reversed",
    );
    const po = await inTenant((tx) => getPurchaseOrder(tx, propertyId, receipt.purchaseOrder!.id));
    expect(po.status).toBe("partially_received");
    expect(po.lines.find((l) => l.item.id === item.soap)!.receivedMilli).toBe(0);
    expect((await inTenant((tx) => getStockItem(tx, propertyId, item.soap!))).onHandMilli).toBe(0);
  });

  it("flags low and out-of-stock items", async () => {
    await inTenant((tx) =>
      issueStock(tx, actor, {
        propertyId,
        department: "kitchen",
        lines: [{ itemId: item.rice!, quantityMilli: 45_000 }],
      }),
    );
    const list = await inTenant((tx) => listStockItems(tx, propertyId, { show: "low" }));
    expect(list.items.map((i) => [i.name, i.level]).sort()).toEqual([
      ["Guest soap", "out"],
      ["Miniket rice", "low"],
    ]);
    expect(list.summary).toMatchObject({ activeCount: 2, lowCount: 1, outCount: 1 });
    expect(await inTenant((tx) => lowStockCount(tx, propertyId))).toBe(2);
  });

  it("keeps stock moves append-only for the app role and other tenants out", async () => {
    const err = await inTenant((tx) =>
      tx
        .update(s.stockMoves)
        .set({ note: "edited" })
        .where(eq(s.stockMoves.propertyId, propertyId)),
    ).then(
      () => null,
      (e: unknown) => e,
    );
    expect(String((err as { cause?: Error })?.cause?.message ?? err)).toMatch(/permission denied/);
    const seen = await inTenant((tx) => tx.select().from(s.stockItems), OTHER);
    expect(seen).toHaveLength(0);
  });
});

describe("expenses", () => {
  let cashEntryOf = "";
  it("adds default categories and refuses cash with the drawer closed", async () => {
    const cats = await inTenant((tx) => listExpenseCategories(tx, actor, propertyId));
    expect(cats.map((c) => c.code)).toContain("utilities");
    const utilities = cats.find((c) => c.code === "utilities")!;
    await expectCode(
      inTenant((tx) =>
        createExpense(tx, actor, {
          propertyId,
          categoryId: utilities.id,
          description: "Generator diesel",
          amountPaisa: 150_000,
          paidFrom: "cashbox",
        }),
      ),
      "cashbox_not_open",
    );
    await inTenant((tx) =>
      openCashboxSession(tx, { propertyId, cashboxId: frontDeskId, floatPaisa: 500_000 }, actor),
    );
  });

  it("pays cash out of the drawer as a petty expense, and voids it back", async () => {
    const cats = await inTenant((tx) => listExpenseCategories(tx, actor, propertyId));
    const transport = cats.find((c) => c.code === "transport")!;
    const e = await inTenant((tx) =>
      createExpense(tx, actor, {
        propertyId,
        categoryId: transport.id,
        description: "CNG to the market",
        amountPaisa: 30_000,
        paidFrom: "cashbox",
      }),
    );
    expect(e).toMatchObject({ code: "EX-0001", paidFrom: "cashbox", status: "posted" });
    const [entry] = await inTenant((tx) =>
      tx.select().from(s.cashboxEntries).where(eq(s.cashboxEntries.sourceId, e.id)),
    );
    expect(entry).toMatchObject({
      direction: "out",
      category: "petty_expense",
      amountPaisa: 30_000,
      sourceType: "expense",
    });
    cashEntryOf = entry!.id;
    // The Cashbox screen cannot reverse it behind Expenses' back.
    const direct = await inTenant((tx) =>
      reverseCashboxEntry(tx, { propertyId, entryId: cashEntryOf, note: "oops" }, actor),
    ).then(
      () => null,
      (x: unknown) => x,
    );
    expect(direct).toBeInstanceOf(CashboxError);
    await expectCode(
      inTenant((tx) =>
        createExpense(tx, actor, {
          propertyId,
          categoryId: transport.id,
          description: "Yesterday",
          amountPaisa: 100,
          paidFrom: "cashbox",
          expenseDate: addDays(TODAY, -1),
        }),
      ),
      "invalid_request",
    );
    const voided = await inTenant((tx) =>
      voidExpense(tx, actor, { propertyId, expenseId: e.id, reason: "Wrong amount" }),
    );
    expect(voided.status).toBe("void");
    await expectCode(
      inTenant((tx) => voidExpense(tx, actor, { propertyId, expenseId: e.id, reason: "Again" })),
      "already_void",
    );
    const back = await inTenant((tx) =>
      tx.select().from(s.cashboxEntries).where(eq(s.cashboxEntries.reversesId, cashEntryOf)),
    );
    expect(back).toHaveLength(1);
  });

  it("pays a supplier against a purchase order, from the bank, never more than owed", async () => {
    const [po] = await inTenant((tx) =>
      tx.select().from(s.purchaseOrders).where(eq(s.purchaseOrders.propertyId, propertyId)),
    );
    await expectCode(
      inTenant((tx) =>
        createExpense(tx, actor, {
          propertyId,
          description: "Too much",
          amountPaisa: po!.totalPaisa + 1,
          paidFrom: "bank",
          purchaseOrderId: po!.id,
        }),
      ),
      "invalid_request",
    );
    const paid = await inTenant((tx) =>
      createExpense(tx, actor, {
        propertyId,
        description: "Rice and soap",
        amountPaisa: 100_000,
        paidFrom: "bank",
        reference: "bKash TX 8F2K",
        purchaseOrderId: po!.id,
        expenseDate: addDays(TODAY, -2),
      }),
    );
    expect(paid.category.name).toBe("Purchases & stock");
    expect(paid.supplier?.name).toBe("Karwan Bazar Traders");
    expect((await inTenant((tx) => getPurchaseOrder(tx, propertyId, po!.id))).paidPaisa).toBe(
      100_000,
    );
    await expectCode(
      inTenant((tx) =>
        attachExpenseReceipt(tx, actor, {
          propertyId,
          expenseId: paid.id,
          receipt: {
            key: `tenants/${OTHER}/properties/${propertyId}/receipts/x`,
            contentType: "image/jpeg",
          },
        }),
      ),
      "invalid_request",
    );
    const withReceipt = await inTenant((tx) =>
      attachExpenseReceipt(tx, actor, {
        propertyId,
        expenseId: paid.id,
        receipt: {
          key: `tenants/${T}/properties/${propertyId}/receipts/${randomUUID()}`,
          contentType: "image/jpeg",
        },
      }),
    );
    expect(withReceipt.hasReceipt).toBe(true);
    const list = await inTenant((tx) =>
      listExpenses(tx, actor, propertyId, { from: addDays(TODAY, -7), to: TODAY }),
    );
    expect(list.totalPaisa).toBe(100_000);
    expect(list.items).toHaveLength(2);
  });
});

describe("other services and meal plans on a stay", () => {
  let bookingId = "";
  let roomId = "";
  let laundryId = "";

  beforeAll(async () => {
    const db = owner.db;
    const [type] = await db
      .insert(s.roomTypes)
      .values({ tenantId: T, propertyId, code: "DLX", name: "Deluxe", baseRatePaisa: 500_000 })
      .returning();
    const [room] = await db
      .insert(s.rooms)
      .values({ tenantId: T, propertyId, roomTypeId: type!.id, number: "204", floor: 2 })
      .returning();
    roomId = room!.id;
    const [g] = await db
      .insert(s.guests)
      .values({ tenantId: T, fullName: "Farhan Kabir", phone: "+8801711000002" })
      .returning();
    const [b] = await db
      .insert(s.bookings)
      .values({
        tenantId: T,
        propertyId,
        code: "BK-8001",
        guestId: g!.id,
        source: "phone",
        status: "confirmed",
        checkIn: TODAY,
        checkOut: addDays(TODAY, 2),
        adults: 2,
        children: 1,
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
      checkIn: TODAY,
      checkOut: addDays(TODAY, 2),
      adults: 2,
      children: 1,
      nightlyRates: [500_000, 500_000],
    });
    const laundry = await inTenant((tx) =>
      createServiceItem(tx, actor, {
        propertyId,
        kind: "laundry",
        name: "Shirt wash",
        unit: "item",
        pricePaisa: 8_000,
      }),
    );
    laundryId = laundry.id;
  });

  it("posts a meal plan to the folio at check-in and counts covers for the kitchen", async () => {
    const plans = await inTenant((tx) => listMealPlans(tx, actor, propertyId));
    expect(plans.map((p) => p.code)).toEqual(["EP", "CP", "MAP", "AP"]);
    const cp = plans.find((p) => p.code === "CP")!;
    await inTenant((tx) =>
      updateMealPlan(tx, {
        propertyId,
        planId: cp.id,
        priceAdultPaisa: 50_000,
        priceChildPaisa: 25_000,
      }),
    );
    const set = await inTenant((tx) =>
      setBookingMealPlan(tx, actor, { propertyId, bookingId, mealPlanId: cp.id }),
    );
    expect(set.postedPaisa).toBe(0);
    await inTenant((tx) =>
      checkIn(
        tx,
        {
          propertyId,
          bookingId,
          expectedVersion: set.version,
          idDocument: { kind: "nid", number: "1990123456" },
          managerOverride: true,
        },
        // After the 14:00 check-in time, so no early check-in fee is charged.
        { ...actor, now: new Date(`${TODAY}T09:00:00Z`) },
      ),
    );
    const lines = await inTenant((tx) =>
      tx.select().from(s.folioLines).where(eq(s.folioLines.propertyId, propertyId)),
    );
    const meal = lines.find((l) => l.description.startsWith("Meal plan CP"))!;
    // 2 nights × (2 × ৳500 + 1 × ৳250) = ৳2,500 net.
    expect(meal.amountPaisa).toBe(250_000);
    const count = await inTenant((tx) =>
      getMealCount(tx, actor, { propertyId, date: addDays(TODAY, 1) }),
    );
    const breakfast = count.meals.find((m) => m.meal === "breakfast")!;
    expect(breakfast).toMatchObject({ adults: 2, children: 1, total: 3, byPlan: { CP: 3 } });
    expect(breakfast.bookings[0]!.rooms).toEqual(["204"]);
    expect(count.meals.find((m) => m.meal === "dinner")!.total).toBe(0);
    // Breakfast on the arrival day is not theirs; on the departure day it is.
    expect(count.forecast[0]!.breakfast).toBe(3);
    const arrival = await inTenant((tx) =>
      getMealCount(tx, actor, { propertyId, date: TODAY, days: 3 }),
    );
    expect(arrival.forecast.map((d) => d.breakfast)).toEqual([0, 3, 3]);
  });

  it("switches the plan in house: old charge reversed, new one posted", async () => {
    const custom = await inTenant((tx) =>
      createMealPlan(tx, actor, {
        propertyId,
        code: "HB2",
        name: "Half board special",
        breakfast: true,
        dinner: true,
        priceAdultPaisa: 90_000,
      }),
    );
    const res = await inTenant((tx) =>
      setBookingMealPlan(tx, actor, { propertyId, bookingId, mealPlanId: custom.id }),
    );
    // 2 nights × 2 adults × ৳900 = ৳3,600 net, plus service charge and VAT.
    expect(res.postedPaisa).toBeGreaterThan(360_000);
    const lines = await inTenant((tx) =>
      tx.select().from(s.folioLines).where(eq(s.folioLines.propertyId, propertyId)),
    );
    expect(
      lines
        .filter((l) => l.description.includes("Meal plan CP"))
        .map((l) => l.amountPaisa)
        .sort(),
    ).toEqual([-250_000, 250_000]);
    const count = await inTenant((tx) => getMealCount(tx, actor, { propertyId, date: TODAY }));
    expect(count.meals.find((m) => m.meal === "dinner")!.total).toBe(3);
  });

  it("sells a service to the folio or for cash, and voids both ways", async () => {
    const folio = await inTenant((tx) =>
      sellService(tx, actor, {
        propertyId,
        serviceId: laundryId,
        quantity: 3,
        settleMethod: "folio",
        bookingId,
        roomId,
      }),
    );
    // ৳240 + 10% SC = ৳264, + 15% VAT on that = ৳303.60.
    expect(folio).toMatchObject({
      code: "SV-0001",
      amountPaisa: 24_000,
      serviceChargePaisa: 2_400,
      vatPaisa: 3_960,
      totalPaisa: 30_360,
      guestName: "Farhan Kabir",
    });
    const cash = await inTenant((tx) =>
      sellService(tx, actor, {
        propertyId,
        serviceId: laundryId,
        quantity: 1,
        settleMethod: "cash",
        guestName: "Walk-in",
      }),
    );
    const [entry] = await inTenant((tx) =>
      tx.select().from(s.cashboxEntries).where(eq(s.cashboxEntries.sourceId, cash.id)),
    );
    expect(entry).toMatchObject({
      direction: "in",
      category: "other_services",
      amountPaisa: cash.totalPaisa,
    });
    await inTenant((tx) =>
      voidServiceOrder(tx, actor, { propertyId, orderId: folio.id, reason: "Not ours" }),
    );
    await inTenant((tx) =>
      voidServiceOrder(tx, actor, { propertyId, orderId: cash.id, reason: "Refunded" }),
    );
    await expectCode(
      inTenant((tx) =>
        voidServiceOrder(tx, actor, { propertyId, orderId: cash.id, reason: "Again" }),
      ),
      "already_void",
    );
    await expectCode(
      inTenant((tx) =>
        sellService(tx, actor, {
          propertyId,
          serviceId: laundryId,
          quantity: 1,
          settleMethod: "folio",
        }),
      ),
      "invalid_request",
    );
  });

  it("builds the profit and loss for the year", async () => {
    const year = Number(TODAY.slice(0, 4));
    const pnl = await inTenant((tx) => getProfitAndLoss(tx, { propertyId, year }));
    const keys = pnl.income.map((l) => l.key);
    expect(keys).toContain("rooms");
    expect(keys).toContain("meals");
    expect(pnl.income.find((l) => l.key === "rooms")!.total).toBe(1_000_000);
    // The switched plan stays; the reversed CP charge nets to zero.
    expect(pnl.income.find((l) => l.key === "meals")!.total).toBe(360_000);
    // Both service sales were voided.
    expect(pnl.income.find((l) => l.key === "services")?.total ?? 0).toBe(0);
    expect(pnl.expenseTotal.total).toBe(100_000);
    expect(pnl.net.total).toBe(pnl.incomeTotal.total - 100_000);
    expect(pnl.vat.total).toBeGreaterThan(0);
  });
});
