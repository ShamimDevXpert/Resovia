import { describe, expect, it } from "vitest";
import {
  barPercent,
  CASH_CATEGORIES,
  CASH_CATEGORY_LABELS,
  closeCheck,
  countedPaisa,
  CountError,
  DENOMINATIONS,
  isManualCategory,
  isValidPin,
  manualCategories,
  normaliseCount,
  sessionTotals,
  sideOf,
  type EntryLike,
} from "./index";

const tk = (taka: number) => taka * 100;

describe("categories", () => {
  it("puts every category on exactly one side", () => {
    expect(sideOf("room_payment")).toBe("in");
    expect(sideOf("handover_in")).toBe("in");
    expect(sideOf("petty_expense")).toBe("out");
    expect(sideOf("handover_out")).toBe("out");
    expect(sideOf("refund")).toBe("out");
  });

  it("never offers system categories by hand", () => {
    for (const kind of ["front_desk", "restaurant"] as const) {
      for (const dir of ["in", "out"] as const) {
        const cats = manualCategories(kind, dir);
        expect(cats).not.toContain("room_payment");
        expect(cats).not.toContain("refund");
        expect(cats).not.toContain("handover_in");
        expect(cats).not.toContain("handover_out");
        for (const c of cats) expect(sideOf(c)).toBe(dir);
      }
    }
  });

  it("leaves restaurant sales to the POS and offers other services to the front desk", () => {
    expect(isManualCategory("restaurant", "in", "restaurant_sales")).toBe(false);
    expect(isManualCategory("restaurant", "in", "other_in")).toBe(true);
    expect(isManualCategory("restaurant", "in", "other_services")).toBe(false);
    expect(isManualCategory("front_desk", "in", "other_services")).toBe(true);
    expect(isManualCategory("front_desk", "in", "restaurant_sales")).toBe(false);
    expect(isManualCategory("front_desk", "in", "petty_expense")).toBe(false);
  });

  it("has a label in both languages for every category", () => {
    for (const c of CASH_CATEGORIES) {
      expect(CASH_CATEGORY_LABELS[c].en.length).toBeGreaterThan(0);
      expect(CASH_CATEGORY_LABELS[c].bn.length).toBeGreaterThan(0);
    }
  });
});

describe("sessionTotals", () => {
  it("is the float alone for an empty session", () => {
    const t = sessionTotals(tk(5000), []);
    expect(t).toMatchObject({ cashInPaisa: 0, cashOutPaisa: 0, expectedPaisa: tk(5000) });
    expect(t.cameFrom).toEqual([]);
    expect(t.went).toEqual([]);
  });

  it("computes float + in − out with category breakdown, largest first", () => {
    const entries: EntryLike[] = [
      { direction: "in", category: "room_payment", amountPaisa: tk(12000) },
      { direction: "in", category: "other_services", amountPaisa: tk(2500) },
      { direction: "in", category: "room_payment", amountPaisa: tk(6200) },
      { direction: "out", category: "petty_expense", amountPaisa: tk(850) },
      { direction: "out", category: "owner_withdrawal", amountPaisa: tk(500) },
    ];
    const t = sessionTotals(tk(5000), entries);
    expect(t.cashInPaisa).toBe(tk(20700));
    expect(t.cashOutPaisa).toBe(tk(1350));
    expect(t.expectedPaisa).toBe(tk(24350));
    expect(t.cameFrom).toEqual([
      { category: "room_payment", amountPaisa: tk(18200) },
      { category: "other_services", amountPaisa: tk(2500) },
    ]);
    expect(t.went).toEqual([
      { category: "petty_expense", amountPaisa: tk(850) },
      { category: "owner_withdrawal", amountPaisa: tk(500) },
    ]);
  });

  it("nets a reversed cash-in out of its own category", () => {
    const t = sessionTotals(tk(1000), [
      { direction: "in", category: "other_services", amountPaisa: tk(300) },
      { direction: "out", category: "other_services", amountPaisa: tk(300) },
      { direction: "in", category: "room_payment", amountPaisa: tk(200) },
    ]);
    expect(t.cashInPaisa).toBe(tk(200));
    expect(t.cashOutPaisa).toBe(0);
    expect(t.expectedPaisa).toBe(tk(1200));
    expect(t.cameFrom.map((c) => c.category)).toEqual(["room_payment"]);
  });

  it("nets a reversed cash-out out of its own category", () => {
    const t = sessionTotals(0, [
      { direction: "out", category: "petty_expense", amountPaisa: tk(100) },
      { direction: "in", category: "petty_expense", amountPaisa: tk(100) },
    ]);
    expect(t.went).toEqual([]);
    expect(t.expectedPaisa).toBe(0);
  });

  it("keeps paisa exact", () => {
    const t = sessionTotals(1, [
      { direction: "in", category: "other_in", amountPaisa: 99 },
      { direction: "out", category: "other_out", amountPaisa: 33 },
    ]);
    expect(t.expectedPaisa).toBe(67);
  });

  it("can go negative when more went out than the drawer held", () => {
    const t = sessionTotals(tk(100), [
      { direction: "out", category: "bank_deposit", amountPaisa: tk(300) },
    ]);
    expect(t.expectedPaisa).toBe(tk(-200));
  });

  it("matches the handover legs: restaurant out equals front desk in", () => {
    const restaurant = sessionTotals(tk(2000), [
      { direction: "in", category: "restaurant_sales", amountPaisa: tk(9000) },
      { direction: "out", category: "handover_out", amountPaisa: tk(5000) },
    ]);
    const frontDesk = sessionTotals(tk(5000), [
      { direction: "in", category: "handover_in", amountPaisa: tk(5000) },
    ]);
    expect(restaurant.expectedPaisa + frontDesk.expectedPaisa).toBe(tk(2000 + 9000 + 5000));
  });
});

describe("barPercent", () => {
  it("scales against the largest category", () => {
    expect(barPercent(tk(18200), tk(18200))).toBe(100);
    expect(barPercent(tk(2500), tk(18200))).toBe(14);
    expect(barPercent(0, tk(10))).toBe(0);
    expect(barPercent(tk(5), 0)).toBe(0);
  });
});

describe("counting the drawer", () => {
  it("lists every Bangladeshi note and coin from ৳1000 down to ৳1", () => {
    expect([...DENOMINATIONS]).toEqual([1000, 500, 200, 100, 50, 20, 10, 5, 2, 1]);
  });

  it("totals a count in paisa", () => {
    expect(countedPaisa({ "1000": 20, "500": 7, "100": 8, "50": 1 })).toBe(tk(24350));
    expect(countedPaisa({ "2": 3, "1": 4, "5": 1 })).toBe(tk(15));
    expect(countedPaisa({})).toBe(0);
  });

  it("refuses unknown denominations, fractions and negatives", () => {
    expect(() => countedPaisa({ "25": 1 } as never)).toThrow(CountError);
    expect(() => countedPaisa({ "100": 1.5 })).toThrow(CountError);
    expect(() => countedPaisa({ "100": -1 })).toThrow(CountError);
  });

  it("normalises to known denominations with a positive count", () => {
    expect(normaliseCount({ "1": 2, "1000": 1, "50": 0 })).toEqual({ "1000": 1, "1": 2 });
  });
});

describe("closeCheck", () => {
  const limit = tk(500);

  it("balances with zero variance", () => {
    expect(closeCheck({ "1000": 5 }, tk(5000), limit)).toEqual({
      countedPaisa: tk(5000),
      expectedPaisa: tk(5000),
      variancePaisa: 0,
      needsApproval: false,
    });
  });

  it("reports short as negative and over as positive", () => {
    expect(closeCheck({ "1000": 4, "500": 1 }, tk(5000), limit).variancePaisa).toBe(tk(-500));
    expect(closeCheck({ "1000": 5, "100": 2 }, tk(5000), limit).variancePaisa).toBe(tk(200));
  });

  it("needs approval only when the variance is over the limit", () => {
    expect(closeCheck({ "1000": 4, "500": 1 }, tk(5000), limit).needsApproval).toBe(false);
    expect(closeCheck({ "1000": 4, "200": 2 }, tk(5000), limit).needsApproval).toBe(true);
    expect(closeCheck({ "1000": 6 }, tk(5000), limit).needsApproval).toBe(true);
  });

  it("needs approval for any variance when the limit is zero", () => {
    expect(closeCheck({ "1": 1 }, 0, 0).needsApproval).toBe(true);
    expect(closeCheck({}, 0, 0).needsApproval).toBe(false);
  });

  it("handles expected amounts with paisa the drawer cannot hold", () => {
    const c = closeCheck({ "100": 1 }, 10050, limit);
    expect(c.variancePaisa).toBe(-50);
    expect(c.needsApproval).toBe(false);
  });
});

describe("isValidPin", () => {
  it("accepts 4 to 6 digits only", () => {
    expect(isValidPin("1234")).toBe(true);
    expect(isValidPin("123456")).toBe(true);
    expect(isValidPin("123")).toBe(false);
    expect(isValidPin("1234567")).toBe(false);
    expect(isValidPin("12a4")).toBe(false);
  });
});
