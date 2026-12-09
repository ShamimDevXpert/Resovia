import { describe, expect, it } from "vitest";
import {
  amountDue,
  discountNeedsApproval,
  kdsColumns,
  lineTotal,
  minutesSince,
  nextKdsStatus,
  orderCode,
  orderKitchenState,
  orderTotals,
  orderTypesFor,
  previousKdsStatus,
  resolveDiscount,
  tableState,
  voidNeedsApproval,
  type KdsItem,
} from "./index";

const RATES = { serviceChargeBps: 1000, vatBps: 1500 };

describe("orderCode", () => {
  it("pads to four digits and grows past 9999", () => {
    expect(orderCode(1)).toBe("RB-0001");
    expect(orderCode(5151)).toBe("RB-5151");
    expect(orderCode(12345)).toBe("RB-12345");
  });
  it("refuses zero and fractions", () => {
    expect(() => orderCode(0)).toThrow();
    expect(() => orderCode(1.5)).toThrow();
  });
});

describe("lineTotal", () => {
  it("adds modifier prices to the unit price and multiplies by quantity", () => {
    expect(lineTotal(45_000, 2)).toBe(90_000);
    expect(lineTotal(45_000, 2, [{ priceDelta: 5_000 }, { priceDelta: 2_000 }])).toBe(104_000);
  });
  it("lets a negative modifier lower the price but never below zero", () => {
    expect(lineTotal(10_000, 1, [{ priceDelta: -3_000 }])).toBe(7_000);
    expect(lineTotal(10_000, 3, [{ priceDelta: -30_000 }])).toBe(0);
  });
  it("refuses bad quantities and prices", () => {
    expect(() => lineTotal(100, 0)).toThrow();
    expect(() => lineTotal(100, 100)).toThrow();
    expect(() => lineTotal(10.5, 1)).toThrow();
    expect(() => lineTotal(-1, 1)).toThrow();
  });
});

describe("orderTotals", () => {
  it("charges service on the net and VAT on net plus service charge", () => {
    // ৳1,000 food, 10% service = ৳100, 15% VAT on ৳1,100 = ৳165.
    expect(orderTotals([60_000, 40_000], 0, RATES)).toEqual({
      subtotal: 100_000,
      discount: 0,
      net: 100_000,
      serviceCharge: 10_000,
      vat: 16_500,
      total: 126_500,
    });
  });
  it("takes the discount off before tax", () => {
    const t = orderTotals([100_000], 10_000, RATES);
    expect(t.net).toBe(90_000);
    expect(t.serviceCharge).toBe(9_000);
    expect(t.vat).toBe(14_850);
    expect(t.total).toBe(113_850);
  });
  it("never discounts more than the subtotal", () => {
    expect(orderTotals([5_000], 9_000, RATES)).toMatchObject({ discount: 5_000, total: 0 });
  });
  it("rounds each tax half away from zero", () => {
    // 10% of 12,345 = 1,234.5 → 1,235; 15% of 13,580 = 2,037.
    const t = orderTotals([12_345], 0, RATES);
    expect(t.serviceCharge).toBe(1_235);
    expect(t.vat).toBe(2_037);
  });
  it("works with no taxes and with no lines", () => {
    expect(orderTotals([1_000], 0, { serviceChargeBps: 0, vatBps: 0 }).total).toBe(1_000);
    expect(orderTotals([], 0, RATES).total).toBe(0);
  });
});

describe("resolveDiscount", () => {
  it("turns a percent into paisa of the subtotal", () => {
    expect(resolveDiscount({ kind: "percent", bps: 1000 }, 126_500)).toBe(12_650);
  });
  it("caps an amount at the subtotal", () => {
    expect(resolveDiscount({ kind: "amount", paisa: 50_000 }, 30_000)).toBe(30_000);
  });
  it("is zero with no discount and refuses nonsense", () => {
    expect(resolveDiscount(null, 10_000)).toBe(0);
    expect(() => resolveDiscount({ kind: "percent", bps: 10_001 }, 1)).toThrow();
    expect(() => resolveDiscount({ kind: "amount", paisa: -1 }, 1)).toThrow();
  });
});

describe("amountDue", () => {
  it("rounds counter payments to the property's unit", () => {
    expect(amountDue(126_551, "cash", 100)).toEqual({ rounding: 49, due: 126_600 });
    expect(amountDue(126_549, "card", 100)).toEqual({ rounding: -49, due: 126_500 });
    expect(amountDue(126_520, "cash", 100)).toEqual({ rounding: -20, due: 126_500 });
  });
  it("leaves room charges for the folio to round", () => {
    expect(amountDue(126_549, "room", 100)).toEqual({ rounding: 0, due: 126_549 });
  });
});

describe("waiter limits", () => {
  it("lets a discount up to the limit through", () => {
    expect(discountNeedsApproval(10_000, 100_000, 1000)).toBe(false);
    expect(discountNeedsApproval(0, 100_000, 0)).toBe(false);
  });
  it("asks for a manager above the limit", () => {
    expect(discountNeedsApproval(10_001, 100_000, 1000)).toBe(true);
    expect(discountNeedsApproval(1, 100_000, 0)).toBe(true);
    expect(discountNeedsApproval(1, 0, 10_000)).toBe(true);
  });
  it("asks for a manager to void anything the kitchen has seen", () => {
    expect(voidNeedsApproval({ kdsStatus: "queued", sentAt: "2026-12-09T03:00:00Z" })).toBe(true);
    expect(voidNeedsApproval({ kdsStatus: "served", sentAt: "2026-12-09T03:00:00Z" })).toBe(true);
    expect(voidNeedsApproval({ kdsStatus: "queued", sentAt: null })).toBe(false);
    expect(voidNeedsApproval({ kdsStatus: "void", sentAt: "2026-12-09T03:00:00Z" })).toBe(false);
  });
});

describe("KDS steps", () => {
  it("bumps queued → preparing → ready → served and stops", () => {
    expect(nextKdsStatus("queued")).toBe("preparing");
    expect(nextKdsStatus("preparing")).toBe("ready");
    expect(nextKdsStatus("ready")).toBe("served");
    expect(nextKdsStatus("served")).toBeNull();
    expect(nextKdsStatus("void")).toBeNull();
  });
  it("steps back one place for a mistaken bump", () => {
    expect(previousKdsStatus("served")).toBe("ready");
    expect(previousKdsStatus("preparing")).toBe("queued");
    expect(previousKdsStatus("queued")).toBeNull();
  });
});

describe("table and order state", () => {
  const open = { status: "open" as const };
  it("shows closed tables and free tables", () => {
    expect(tableState({ status: "closed" }, open, [{ kdsStatus: "queued" }])).toBe("closed");
    expect(tableState({ status: "active" }, null)).toBe("free");
    expect(tableState({ status: "active" }, { status: "settled" })).toBe("free");
  });
  it("shows a QR order waiting for a waiter", () => {
    expect(tableState({ status: "active" }, { status: "needs_approval" }, [])).toBe(
      "needs_approval",
    );
  });
  it("is queued until the kitchen starts, preparing once it has, served when all served", () => {
    expect(tableState({ status: "active" }, open, [{ kdsStatus: "queued" }])).toBe("queued");
    expect(
      tableState({ status: "active" }, open, [{ kdsStatus: "queued" }, { kdsStatus: "preparing" }]),
    ).toBe("preparing");
    expect(
      tableState({ status: "active" }, open, [{ kdsStatus: "served" }, { kdsStatus: "void" }]),
    ).toBe("served");
  });
  it("counts items waiting at the pass", () => {
    expect(
      orderKitchenState(open, [
        { kdsStatus: "ready" },
        { kdsStatus: "served" },
        { kdsStatus: "ready" },
      ]),
    ).toEqual({ state: "preparing", readyCount: 2 });
  });
  it("treats an open order with every item voided as queued", () => {
    expect(orderKitchenState(open, [{ kdsStatus: "void" }]).state).toBe("queued");
  });
});

describe("kdsColumns", () => {
  const item = (
    id: string,
    orderId: string,
    kdsStatus: KdsItem["kdsStatus"],
    station: KdsItem["station"],
    sentAt: string | null,
  ): KdsItem => ({ id, orderId, kdsStatus, station, sentAt });
  const items = [
    item("a", "o1", "queued", "kitchen", "2026-12-09T03:05:00Z"),
    item("b", "o1", "preparing", "kitchen", "2026-12-09T03:05:00Z"),
    item("c", "o2", "queued", "bar", "2026-12-09T03:01:00Z"),
    item("d", "o2", "queued", "kitchen", "2026-12-09T03:02:00Z"),
    item("e", "o3", "queued", "kitchen", null),
    item("f", "o3", "served", "kitchen", "2026-12-09T03:00:00Z"),
    item("g", "o4", "ready", "bar", "2026-12-09T03:00:00Z"),
  ];
  it("groups items by order in each column, oldest ticket first", () => {
    const cols = kdsColumns(items);
    expect(cols.queued.map((t) => [t.orderId, t.items.map((i) => i.id)])).toEqual([
      ["o2", ["c", "d"]],
      ["o1", ["a"]],
    ]);
    expect(cols.queued[0]!.sentAt).toBe("2026-12-09T03:01:00Z");
    expect(cols.preparing.map((t) => t.orderId)).toEqual(["o1"]);
    expect(cols.ready.map((t) => t.orderId)).toEqual(["o4"]);
  });
  it("filters by station", () => {
    const bar = kdsColumns(items, "bar");
    expect(bar.queued.map((t) => t.items.map((i) => i.id))).toEqual([["c"]]);
    expect(bar.preparing).toEqual([]);
    expect(kdsColumns(items, "kitchen").ready).toEqual([]);
  });
});

describe("helpers", () => {
  it("counts whole minutes", () => {
    expect(minutesSince("2026-12-09T03:00:00Z", new Date("2026-12-09T03:14:59Z"))).toBe(14);
    expect(minutesSince("2026-12-09T03:10:00Z", new Date("2026-12-09T03:00:00Z"))).toBe(0);
  });
  it("offers room service only with rooms", () => {
    expect(orderTypesFor(true)).toEqual(["dine_in", "room_service", "takeaway"]);
    expect(orderTypesFor(false)).toEqual(["dine_in", "takeaway"]);
  });
});
