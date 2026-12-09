import { describe, expect, it } from "vitest";
import { isReceiptKeyFor, receiptKeyPrefix, voidRefusal, cashCategoryForExpense } from "./expenses";
import { buildPnl, pnlCsvRows } from "./finance";
import {
  averageCostAfterReceipt,
  formatQty,
  moveValue,
  parseQty,
  payState,
  poStatusAfterReceipt,
  signedQty,
  stockLevel,
  suggestedOrderMilli,
} from "./inventory";
import { isMealServedOn, mealCounts, mealPlanCharge, type MealStay } from "./meals";
import { priceServiceSale, serviceLineDescription } from "./services";

describe("inventory quantities and cost", () => {
  it("parses and prints thousandths exactly", () => {
    expect(parseQty("1.5")).toBe(1500);
    expect(parseQty("2")).toBe(2000);
    expect(parseQty("0.125")).toBe(125);
    expect(parseQty("1,250")).toBe(1_250_000);
    expect(parseQty("-3.2")).toBe(-3200);
    expect(() => parseQty("1.2345")).toThrow();
    expect(() => parseQty("abc")).toThrow();
    expect(formatQty(1500)).toBe("1.5");
    expect(formatQty(2000)).toBe("2");
    expect(formatQty(125)).toBe("0.125");
    expect(formatQty(-3200)).toBe("-3.2");
  });

  it("values stock and moves the weighted average on receipts only", () => {
    expect(moveValue(1500, 12_000)).toBe(18_000);
    expect(moveValue(333, 100)).toBe(33);
    expect(
      averageCostAfterReceipt({
        onHandMilli: 37_500,
        avgCostPaisa: 7_000,
        inMilli: 25_000,
        unitCostPaisa: 7_600,
      }),
    ).toBe(7_240);
    expect(
      averageCostAfterReceipt({
        onHandMilli: 0,
        avgCostPaisa: 7_000,
        inMilli: 1_000,
        unitCostPaisa: 9_000,
      }),
    ).toBe(9_000);
    expect(
      averageCostAfterReceipt({
        onHandMilli: 5_000,
        avgCostPaisa: 7_000,
        inMilli: 0,
        unitCostPaisa: 9_000,
      }),
    ).toBe(7_000);
  });

  it("flags low and out of stock and suggests a reorder", () => {
    expect(stockLevel(0, 10_000)).toBe("out");
    expect(stockLevel(10_000, 10_000)).toBe("low");
    expect(stockLevel(10_001, 10_000)).toBe("ok");
    expect(stockLevel(5, null)).toBe("ok");
    expect(suggestedOrderMilli(4_000, 10_000)).toBe(16_000);
    expect(suggestedOrderMilli(4_000, null)).toBe(0);
  });

  it("signs moves and tracks purchase orders", () => {
    expect(signedQty("issue", 500)).toBe(-500);
    expect(signedQty("purchase", 500)).toBe(500);
    expect(signedQty("adjustment", -500)).toBe(-500);
    const line = (q: number, r: number) => ({
      quantityMilli: q,
      receivedMilli: r,
      unitCostPaisa: 100,
    });
    expect(poStatusAfterReceipt([line(10, 0), line(5, 0)])).toBe("ordered");
    expect(poStatusAfterReceipt([line(10, 4), line(5, 0)])).toBe("partially_received");
    expect(poStatusAfterReceipt([line(10, 10), line(5, 5)])).toBe("received");
    expect(payState(1000, 0)).toBe("unpaid");
    expect(payState(1000, 400)).toBe("partly_paid");
    expect(payState(1000, 1000)).toBe("paid");
  });
});

describe("expenses", () => {
  it("files supplier payments and petty cash under their cashbox categories", () => {
    expect(cashCategoryForExpense({ purchaseOrderId: "po" })).toBe("supplier_payment");
    expect(cashCategoryForExpense({})).toBe("petty_expense");
  });

  it("accepts only receipt keys under the tenant and property", () => {
    const key = `${receiptKeyPrefix("t1", "p1")}abc-123`;
    expect(isReceiptKeyFor(key, "t1", "p1")).toBe(true);
    expect(isReceiptKeyFor(key, "t2", "p1")).toBe(false);
    expect(isReceiptKeyFor(`${receiptKeyPrefix("t1", "p1")}../x`, "t1", "p1")).toBe(false);
  });

  it("voids cash only while the drawer day is open", () => {
    expect(voidRefusal({ status: "posted", paidFrom: "cashbox", sessionOpen: true })).toBeNull();
    expect(voidRefusal({ status: "posted", paidFrom: "cashbox", sessionOpen: false })).toBe(
      "session_closed",
    );
    expect(voidRefusal({ status: "posted", paidFrom: "bank", sessionOpen: null })).toBeNull();
    expect(voidRefusal({ status: "void", paidFrom: "bank", sessionOpen: null })).toBe(
      "already_void",
    );
  });
});

describe("services", () => {
  it("prices a sale like a folio line: service charge, then VAT on net + SC", () => {
    expect(
      priceServiceSale(
        { unitPricePaisa: 8_000, quantity: 3, serviceCharge: true, vat: true },
        { serviceChargeBps: 1000, vatBps: 1500 },
      ),
    ).toEqual({ amount: 24_000, serviceCharge: 2_400, vat: 3_960, total: 30_360 });
    expect(
      priceServiceSale(
        { unitPricePaisa: 250_000, quantity: 1, serviceCharge: false, vat: true },
        { serviceChargeBps: 1000, vatBps: 1500 },
      ),
    ).toEqual({ amount: 250_000, serviceCharge: 0, vat: 37_500, total: 287_500 });
    expect(() =>
      priceServiceSale(
        { unitPricePaisa: 1, quantity: 0, serviceCharge: true, vat: true },
        { serviceChargeBps: 0, vatBps: 0 },
      ),
    ).toThrow();
    expect(serviceLineDescription("Shirt wash", 3, "SV-0001")).toBe("Shirt wash ×3 · SV-0001");
  });
});

describe("meals", () => {
  const stay = { checkIn: "2026-12-10", checkOut: "2026-12-12" };
  it("serves breakfast the morning after each night, lunch and dinner on each night", () => {
    expect(isMealServedOn("breakfast", stay, "2026-12-10")).toBe(false);
    expect(isMealServedOn("breakfast", stay, "2026-12-11")).toBe(true);
    expect(isMealServedOn("breakfast", stay, "2026-12-12")).toBe(true);
    expect(isMealServedOn("dinner", stay, "2026-12-10")).toBe(true);
    expect(isMealServedOn("dinner", stay, "2026-12-12")).toBe(false);
    expect(isMealServedOn("lunch", stay, "2026-12-11")).toBe(true);
  });

  it("counts covers by meal and plan, ignoring cancelled stays", () => {
    const base: Omit<
      MealStay,
      "bookingId" | "code" | "planCode" | "breakfast" | "lunch" | "dinner" | "status"
    > = {
      guestName: "G",
      rooms: ["101"],
      ...stay,
      adults: 2,
      children: 1,
    };
    const stays: MealStay[] = [
      {
        ...base,
        bookingId: "a",
        code: "BK-1",
        planCode: "CP",
        breakfast: true,
        lunch: false,
        dinner: false,
        status: "checked_in",
      },
      {
        ...base,
        bookingId: "b",
        code: "BK-2",
        planCode: "AP",
        breakfast: true,
        lunch: true,
        dinner: true,
        status: "confirmed",
        adults: 1,
        children: 0,
        rooms: ["102"],
      },
      {
        ...base,
        bookingId: "c",
        code: "BK-3",
        planCode: "AP",
        breakfast: true,
        lunch: true,
        dinner: true,
        status: "cancelled",
      },
    ];
    const [breakfast, lunch, dinner] = mealCounts(stays, "2026-12-11");
    expect(breakfast).toMatchObject({ total: 4, adults: 3, children: 1, byPlan: { CP: 3, AP: 1 } });
    expect(breakfast!.bookings.map((b) => b.code)).toEqual(["BK-1", "BK-2"]);
    expect(lunch!.total).toBe(1);
    expect(dinner!.total).toBe(1);
  });

  it("charges nights × (adults × adult price + children × child price)", () => {
    expect(
      mealPlanCharge({
        ...stay,
        adults: 2,
        children: 1,
        priceAdultPaisa: 50_000,
        priceChildPaisa: 25_000,
      }),
    ).toEqual({ nights: 2, amount: 250_000 });
    expect(
      mealPlanCharge({ ...stay, adults: 2, children: 0, priceAdultPaisa: 0, priceChildPaisa: 0 })
        .amount,
    ).toBe(0);
  });
});

describe("profit and loss", () => {
  it("adds income net of tax, expenses by category, net and margin", () => {
    const p = buildPnl({
      year: 2026,
      throughMonth: 3,
      income: [
        { source: "rooms", month: 1, net: 1_000_000, serviceCharge: 100_000, vat: 165_000 },
        { source: "restaurant", month: 1, net: 200_000, serviceCharge: 20_000, vat: 33_000 },
        { source: "rooms", month: 2, net: 500_000, serviceCharge: 50_000, vat: 82_500 },
        { source: "rooms", month: 7, net: 999_999, serviceCharge: 0, vat: 0 },
      ],
      expenses: [
        { categoryId: "u", name: { en: "Utilities", bn: "ইউটিলিটি" }, month: 1, amount: 300_000 },
        { categoryId: null, name: { en: "Cash", bn: "নগদ" }, month: 2, amount: 50_000 },
        { categoryId: "s", name: { en: "Salaries", bn: "বেতন" }, month: 2, amount: 600_000 },
      ],
    });
    expect(p.months).toEqual([1, 2, 3]);
    expect(p.income.map((l) => l.key)).toEqual(["rooms", "restaurant"]);
    expect(p.incomeTotal.months).toEqual([1_200_000, 500_000, 0]);
    expect(p.expenses.map((l) => l.key)).toEqual(["s", "u", "unrecorded_cash"]);
    expect(p.net.months).toEqual([900_000, -150_000, 0]);
    expect(p.net.total).toBe(750_000);
    expect(p.marginBps).toEqual([7500, -3000, null]);
    expect(p.vat.total).toBe(280_500);
    const csv = pnlCsvRows(p, "en");
    expect(csv[0]).toEqual(["Line", "Jan 2026", "Feb 2026", "Mar 2026", "Total"]);
    expect(csv.find((r) => r[0] === "Net profit")).toEqual([
      "Net profit",
      "9000.00",
      "-1500.00",
      "0.00",
      "7500.00",
    ]);
  });
});
