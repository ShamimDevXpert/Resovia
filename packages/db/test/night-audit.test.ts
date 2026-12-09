import { randomUUID } from "node:crypto";
import { diffDays } from "@resovia/core/rates";
import { and, eq, isNull } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../src/client";
import {
  findDueAudits,
  getAuditStatus,
  NightAuditError,
  recordAuditFailure,
  reportRecipients,
  runNightAudit,
  updateAuditSettings,
} from "../src/night-audit/index";
import {
  getCashboxReport,
  getOccupancyReport,
  getPaymentsReport,
  getPosItemsReport,
  getRevenueReport,
} from "../src/reports/index";
import * as s from "../src/schema/index";
import { withTenant } from "../src/with-tenant";
import { TEST_APP_URL, TEST_OWNER_URL } from "./env";

const app = createDb(TEST_APP_URL);
const owner = createDb(TEST_OWNER_URL);

const T = randomUUID();
const OTHER = randomUUID();
const OWNER = `owner-${T}`;
const MANAGER = `manager-${T}`;
let propertyId = "";
let otherPropertyId = "";
let deluxe = "";
let guestId = "";
const roomIds: Record<string, string> = {};
const bookingIds: Record<string, string> = {};
const lineIds: Record<string, string> = {};

// Asia/Dhaka is UTC+6. 06:00 local on 11 Nov: the 10th may close.
const NOW = new Date("2026-11-11T00:00:00Z");
const CLOSING = "2026-11-10";

const inTenant = <R>(fn: Parameters<typeof withTenant<R>>[1], tenantId = T) =>
  withTenant({ tenantId, userId: MANAGER, propertyId }, fn, app.db);

const expectCode = async (promise: Promise<unknown>, code: string) => {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(NightAuditError);
  expect((err as NightAuditError).code).toBe(code);
};

let seq = 0;
const stay = async (
  key: string,
  room: string | null,
  checkIn: string,
  checkOut: string,
  status: "tentative" | "confirmed" | "checked_in" | "checked_out",
  extra: { source?: "direct" | "ota"; discount?: number; rate?: number } = {},
) => {
  seq += 1;
  const [b] = await owner.db
    .insert(s.bookings)
    .values({
      tenantId: T,
      propertyId,
      code: `BK-${String(7000 + seq)}`,
      guestId,
      source: extra.source ?? "direct",
      status,
      checkIn,
      checkOut,
      discountPaisa: extra.discount ?? 0,
      createdBy: MANAGER,
    })
    .returning();
  const [line] = await owner.db
    .insert(s.bookingRooms)
    .values({
      tenantId: T,
      propertyId,
      bookingId: b!.id,
      roomTypeId: deluxe,
      roomId: room ? roomIds[room]! : null,
      checkIn,
      checkOut,
      nightlyRates: Array.from(
        { length: diffDays(checkIn, checkOut) },
        () => extra.rate ?? 500_000,
      ),
      holdsInventory: status !== "checked_out",
    })
    .returning();
  bookingIds[key] = b!.id;
  lineIds[key] = line!.id;
  return b!;
};

/** Room charges as check-in posts them: one line per night. */
const postNights = async (key: string, dates: string[]) => {
  const [folio] = await owner.db
    .insert(s.folios)
    .values({ tenantId: T, propertyId, bookingId: bookingIds[key]! })
    .returning();
  for (const date of dates) {
    await owner.db.insert(s.folioLines).values({
      tenantId: T,
      propertyId,
      folioId: folio!.id,
      kind: "room",
      description: `Room, night of ${date}`,
      serviceDate: date,
      bookingRoomId: lineIds[key]!,
      amountPaisa: 500_000,
      totalPaisa: 500_000,
      postedBy: MANAGER,
    });
  }
};

const roomLines = async (key: string) =>
  inTenant((tx) =>
    tx
      .select()
      .from(s.folioLines)
      .innerJoin(s.folios, eq(s.folios.id, s.folioLines.folioId))
      .where(and(eq(s.folios.bookingId, bookingIds[key]!), eq(s.folioLines.kind, "room"))),
  );

beforeAll(async () => {
  const db = owner.db;
  await db.insert(s.plans).values({ code: "ultra", name: "Ultra" }).onConflictDoNothing();
  for (const id of [T, OTHER])
    await db.insert(s.tenants).values({ id, name: "NA", slug: `na-${id}` });
  const [p] = await db
    .insert(s.properties)
    .values({
      tenantId: T,
      type: "hotel",
      name: "Lake View",
      slug: "main",
      businessDate: CLOSING,
      onboardingCompletedAt: new Date("2026-01-01T00:00:00Z"),
    })
    .returning();
  propertyId = p!.id;
  const [op] = await db
    .insert(s.properties)
    .values({
      tenantId: OTHER,
      type: "hotel",
      name: "Elsewhere",
      slug: "other",
      onboardingCompletedAt: new Date("2026-01-01T00:00:00Z"),
      nightAuditTime: "23:59",
    })
    .returning();
  otherPropertyId = op!.id;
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
    .values({ tenantId: T, fullName: "Nusrat Jahan", phone: "+8801711000002" })
    .returning();
  guestId = g!.id;
  const roleIds = new Map(
    (await db.select().from(s.roles).where(isNull(s.roles.tenantId))).map((r) => [r.key, r.id]),
  );
  for (const [id, role, name, locale] of [
    [OWNER, "owner", "Sadia Owner", "bn"],
    [MANAGER, "manager", "Farhana Manager", "en"],
  ] as const) {
    await db.insert(s.user).values({ id, name, email: `${id}@t.test`, locale });
    await db.insert(s.memberships).values({ tenantId: T, userId: id, roleId: roleIds.get(role)! });
  }

  // A: in house 9th-12th, check-in posted all three nights.
  await stay("A", "101", "2026-11-09", "2026-11-12", "checked_in", { discount: 150_000 });
  await postNights("A", ["2026-11-09", "2026-11-10", "2026-11-11"]);
  // B: in house 10th-13th, extended after check-in: nothing posted for the 10th.
  await stay("B", "102", "2026-11-10", "2026-11-13", "checked_in", {
    source: "ota",
    rate: 700_000,
  });
  await postNights("B", []);
  // C: confirmed for the 10th, never came.
  await stay("C", "103", "2026-11-10", "2026-11-12", "confirmed");
  // D: confirmed for the 11th (tomorrow): untouched.
  await stay("D", "104", "2026-11-11", "2026-11-13", "confirmed");
  // E: due out on the 10th, still checked in.
  await stay("E", "105", "2026-11-09", "2026-11-10", "checked_in");
  await postNights("E", ["2026-11-09"]);
  // F: tentative for the 10th, never confirmed.
  await stay("F", null, "2026-11-10", "2026-11-11", "tentative");
  // G: stayed 8th-10th, checked out.
  await stay("G", "106", "2026-11-08", "2026-11-10", "checked_out");

  // Front desk cashbox left open on the 10th, with a cash payment and a refund.
  const [box] = await db
    .insert(s.cashboxes)
    .values({ tenantId: T, propertyId, kind: "front_desk", name: "Front desk" })
    .returning();
  await db.insert(s.cashboxSessions).values({
    tenantId: T,
    propertyId,
    cashboxId: box!.id,
    businessDate: CLOSING,
    openingFloatPaisa: 500_000,
    openedBy: MANAGER,
  });
  const [pay] = await db
    .insert(s.payments)
    .values({
      tenantId: T,
      propertyId,
      bookingId: bookingIds.A!,
      method: "cash",
      amountPaisa: 1_000_000,
      receivedBy: MANAGER,
      receivedAt: new Date("2026-11-10T06:00:00Z"),
    })
    .returning();
  await db.insert(s.payments).values({
    tenantId: T,
    propertyId,
    bookingId: bookingIds.A!,
    method: "cash",
    amountPaisa: -200_000,
    reversesId: pay!.id,
    reason: "Overpaid",
    receivedBy: MANAGER,
    receivedAt: new Date("2026-11-10T07:00:00Z"),
  });
  await db.insert(s.payments).values({
    tenantId: T,
    propertyId,
    bookingId: bookingIds.B!,
    method: "bkash",
    amountPaisa: 300_000,
    receivedBy: MANAGER,
    // 23:30 local on the 10th is still the 10th.
    receivedAt: new Date("2026-11-10T17:30:00Z"),
  });

  // Restaurant: one takeaway paid by card on the 10th.
  const [outlet] = await db
    .insert(s.outlets)
    .values({ tenantId: T, propertyId, name: "Lakeside Restaurant" })
    .returning();
  const [order] = await db
    .insert(s.posOrders)
    .values({
      tenantId: T,
      propertyId,
      outletId: outlet!.id,
      code: "RB-0001",
      type: "takeaway",
      status: "settled",
      serviceChargeBps: 0,
      vatBps: 0,
      subtotalPaisa: 90_000,
      totalPaisa: 90_000,
      settleMethod: "card",
      paidPaisa: 90_000,
      settledAt: new Date("2026-11-10T10:00:00Z"),
    })
    .returning();
  for (const [name, qty, price, status] of [
    ["Beef Tehari", 2, 30_000, "served"],
    ["Mango Lassi", 3, 10_000, "served"],
    ["Fish Fry", 1, 40_000, "void"],
  ] as const) {
    await db.insert(s.posOrderItems).values({
      tenantId: T,
      propertyId,
      orderId: order!.id,
      name,
      station: "kitchen",
      unitPricePaisa: price,
      quantity: qty,
      lineTotalPaisa: price * qty,
      kdsStatus: status,
      sentAt: new Date("2026-11-10T09:00:00Z"),
      ...(status === "void"
        ? { voidedAt: new Date("2026-11-10T09:10:00Z"), voidReason: "Out of stock" }
        : {}),
    });
  }
});

afterAll(async () => {
  for (const id of [T, OTHER]) await owner.db.delete(s.tenants).where(eq(s.tenants.id, id));
  await app.close();
  await owner.close();
});

describe("scheduler lookup", () => {
  it("lists properties whose audit time has passed, across tenants", async () => {
    const due = await findDueAudits(app.db, NOW);
    expect(due).toContainEqual({ tenantId: T, propertyId, businessDate: CLOSING });
    // The other property audits at 23:59 local and has never run: it would close the 10th at 23:59 on the 11th.
    expect(due.find((d) => d.propertyId === otherPropertyId)).toBeUndefined();
  });
});

describe("runNightAudit", () => {
  let runId = "";

  it("refuses to run before the audit time", async () => {
    await expectCode(
      inTenant((tx) =>
        runNightAudit(
          tx,
          { tenantId: T, now: new Date("2026-11-10T19:00:00Z") },
          { propertyId, trigger: "schedule" },
        ),
      ),
      "not_due",
    );
  });

  it("closes the day: posts missing nights, marks no-shows, creates stay-overs, warns and rolls the date", async () => {
    const res = await inTenant((tx) =>
      runNightAudit(
        tx,
        { tenantId: T, now: NOW },
        { propertyId, trigger: "schedule", businessDate: CLOSING },
      ),
    );
    expect(res.outcome).toBe("completed");
    runId = res.runId;
    const s1 = res.summary;
    expect(s1.businessDate).toBe(CLOSING);
    expect(s1.nextBusinessDate).toBe("2026-11-11");
    expect(s1.roomCharges).toEqual({ inHouseLines: 2, posted: 1, amountPaisa: 700_000 });
    expect(s1.noShows).toEqual({ count: 1, codes: [expect.stringMatching(/^BK-/)] });
    expect(s1.stayOverTasks.created).toBe(2);
    expect(s1.openCashboxes).toEqual([
      { name: "Front desk", businessDate: CLOSING, openedBy: "Farhana Manager" },
    ]);
    expect(s1.warnings.dueOutNotCheckedOut).toHaveLength(1);
    expect(s1.warnings.unconfirmedArrivals).toHaveLength(1);
    // Sold on the 10th: A and B (C became a no-show; E and G left that morning).
    expect(s1.day).toMatchObject({
      roomsAvailable: 8,
      roomsSold: 2,
      occupancyBps: 2500,
      roomRevenuePaisa: 450_000 + 700_000,
      arrivals: 1,
      departures: 1,
      inHouse: 2,
      paymentsTotalPaisa: 800_000 + 300_000 + 90_000,
      restaurant: { orders: 1, salesPaisa: 90_000 },
    });

    // The posted line for B carries VAT and service charge from the property.
    const b = await roomLines("B");
    expect(b).toHaveLength(1);
    expect(b[0]!.folio_lines).toMatchObject({
      serviceDate: CLOSING,
      amountPaisa: 700_000,
      postedBy: "system:night-audit",
    });
    expect(b[0]!.folio_lines.vatPaisa).toBeGreaterThan(0);
    expect(await roomLines("A")).toHaveLength(3);

    const [c] = await inTenant((tx) =>
      tx.select().from(s.bookings).where(eq(s.bookings.id, bookingIds.C!)),
    );
    expect(c!.status).toBe("no_show");
    const [d] = await inTenant((tx) =>
      tx.select().from(s.bookings).where(eq(s.bookings.id, bookingIds.D!)),
    );
    expect(d!.status).toBe("confirmed");

    const tasks = await inTenant((tx) =>
      tx.select().from(s.hkTasks).where(eq(s.hkTasks.businessDate, "2026-11-11")),
    );
    expect(tasks.map((t) => t.source)).toEqual(["night_audit", "night_audit"]);

    const [prop] = await inTenant((tx) =>
      tx.select().from(s.properties).where(eq(s.properties.id, propertyId)),
    );
    expect(prop!.businessDate).toBe("2026-11-11");
    const logs = await inTenant((tx) =>
      tx.select().from(s.auditLogs).where(eq(s.auditLogs.action, "night_audit.completed")),
    );
    expect(logs).toHaveLength(1);
  });

  it("is idempotent per business date", async () => {
    const again = await inTenant((tx) =>
      runNightAudit(
        tx,
        { tenantId: T, now: NOW },
        { propertyId, trigger: "schedule", businessDate: CLOSING },
      ),
    );
    expect(again).toMatchObject({ outcome: "already_done", runId });
    expect(await roomLines("B")).toHaveLength(1);
    const runs = await inTenant((tx) => tx.select().from(s.nightAuditRuns));
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ status: "completed", attempts: 1, trigger: "schedule" });
  });

  it("does not close the next day until its audit time", async () => {
    await expectCode(
      inTenant((tx) =>
        runNightAudit(tx, { tenantId: T, now: NOW }, { propertyId, trigger: "manual" }),
      ),
      "not_due",
    );
    expect(await findDueAudits(app.db, NOW)).not.toContainEqual(
      expect.objectContaining({ propertyId }),
    );
  });

  it("reports status and the run history", async () => {
    const status = await inTenant((tx) => getAuditStatus(tx, propertyId, NOW));
    expect(status).toMatchObject({
      openBusinessDate: "2026-11-11",
      closing: "2026-11-11",
      due: false,
      dueFrom: { date: "2026-11-12", time: "02:00" },
      auditTime: "02:00",
    });
    expect(status.runs).toHaveLength(1);
  });

  it("keeps runs inside their tenant", async () => {
    const seen = await withTenant(
      { tenantId: OTHER, userId: "x" },
      (tx) => tx.select().from(s.nightAuditRuns),
      app.db,
    );
    expect(seen).toHaveLength(0);
  });

  it("records a failed attempt and lets it be retried", async () => {
    await inTenant((tx) =>
      recordAuditFailure(
        tx,
        { tenantId: T, now: NOW },
        {
          propertyId,
          businessDate: "2026-11-11",
          trigger: "schedule",
          error: "boom",
        },
      ),
    );
    const later = new Date("2026-11-12T00:00:00Z");
    const res = await inTenant((tx) =>
      runNightAudit(
        tx,
        { tenantId: T, userId: MANAGER, now: later },
        { propertyId, trigger: "manual" },
      ),
    );
    expect(res.outcome).toBe("completed");
    const [run] = await inTenant((tx) =>
      tx.select().from(s.nightAuditRuns).where(eq(s.nightAuditRuns.businessDate, "2026-11-11")),
    );
    expect(run).toMatchObject({
      status: "completed",
      attempts: 2,
      trigger: "manual",
      triggeredBy: MANAGER,
      error: null,
    });
  });

  it("changes the audit time and validates it", async () => {
    await expectCode(
      inTenant((tx) => updateAuditSettings(tx, propertyId, { auditTime: "25:00" })),
      "invalid_request",
    );
    expect(
      await inTenant((tx) =>
        updateAuditSettings(tx, propertyId, { auditTime: "03:30", dailyReportEmail: false }),
      ),
    ).toEqual({
      auditTime: "03:30",
      dailyReportEmail: false,
    });
  });

  it("sends the report to owners in their language", async () => {
    expect(await inTenant((tx) => reportRecipients(tx, propertyId))).toEqual([
      { email: `${OWNER}@t.test`, name: "Sadia Owner", locale: "bn" },
    ]);
  });
});

describe("reports", () => {
  const range = { from: "2026-11-08", to: "2026-11-12" };

  it("occupancy, ADR and RevPAR per day", async () => {
    const r = await inTenant((tx) => getOccupancyReport(tx, { propertyId, ...range, now: NOW }));
    const sold = Object.fromEntries(r.days.map((d) => [d.date, d.sold]));
    // 8th: G. 9th: A, E, G. 10th: A, B. 11th: A, B (D became a no-show when the 11th closed). 12th: B.
    expect(sold).toEqual({
      "2026-11-08": 1,
      "2026-11-09": 3,
      "2026-11-10": 2,
      "2026-11-11": 2,
      "2026-11-12": 1,
    });
    expect(r.days.find((d) => d.date === "2026-11-10")).toMatchObject({
      available: 8,
      occupancyBps: 2500,
      revenue: 1_150_000,
      adrPaisa: 575_000,
    });
    expect(r.total.sold).toBe(9);
    expect(r.byType).toEqual([
      { roomTypeId: deluxe, name: "Deluxe", nights: 9, revenue: r.total.revenue },
    ]);
  });

  it("revenue by source", async () => {
    const r = await inTenant((tx) => getRevenueReport(tx, { propertyId, ...range, now: NOW }));
    expect(r.bySource.map((x) => [x.source, x.nights])).toEqual([
      ["direct", 6],
      ["ota", 3],
    ]);
    expect(r.restaurant).toEqual({ orders: 1, sales: 90_000, net: 90_000 });
  });

  it("payments by method, refunds netted, restaurant included", async () => {
    const r = await inTenant((tx) => getPaymentsReport(tx, { propertyId, ...range }));
    expect(r.methods).toEqual([
      {
        method: "cash",
        count: 1,
        received: 1_000_000,
        refunded: 200_000,
        frontDesk: 800_000,
        restaurant: 0,
        net: 800_000,
      },
      {
        method: "card",
        count: 1,
        received: 0,
        refunded: 0,
        frontDesk: 0,
        restaurant: 90_000,
        net: 90_000,
      },
      {
        method: "bkash",
        count: 1,
        received: 300_000,
        refunded: 0,
        frontDesk: 300_000,
        restaurant: 0,
        net: 300_000,
      },
    ]);
    expect(r.total).toBe(1_190_000);
    expect(r.byDay).toEqual([{ date: "2026-11-10", amount: 1_190_000 }]);
  });

  it("cashbox history", async () => {
    const r = await inTenant((tx) => getCashboxReport(tx, { propertyId, ...range }));
    expect(r.sessions).toHaveLength(1);
    expect(r.sessions[0]).toMatchObject({
      cashbox: "Front desk",
      status: "open",
      openingFloat: 500_000,
      expected: 500_000,
      openedBy: "Farhana Manager",
    });
    expect(r.totals).toMatchObject({ days: 1, open: 1 });
  });

  it("POS sales by item, voids left out", async () => {
    const r = await inTenant((tx) => getPosItemsReport(tx, { propertyId, ...range }));
    expect(r.items.map((i) => [i.name, i.quantity, i.sales])).toEqual([
      ["Beef Tehari", 2, 60_000],
      ["Mango Lassi", 3, 30_000],
    ]);
    expect(r.totals).toEqual({ quantity: 5, sales: 90_000 });
  });
});
