import { describe, expect, it } from "vitest";
import {
  amountDueNow,
  balanceAtProperty,
  commissionAmount,
  commissionRateFor,
  guestBookingState,
  holdExpiresAt,
  normalizePlace,
  placeMatches,
  sortListings,
  spreadParty,
  stayTotal,
} from "./index";

describe("commission", () => {
  it("charges the plan rate on marketplace bookings only", () => {
    expect(commissionRateFor("marketplace", 800)).toBe(800);
    for (const s of [
      "walk_in",
      "phone",
      "direct",
      "website",
      "ota",
      "agent",
      "corporate",
    ] as const) {
      expect(commissionRateFor(s, 800)).toBe(0);
    }
  });
  it("refuses rates outside 0..10000 bps", () => {
    expect(() => commissionRateFor("marketplace", -1)).toThrow();
    expect(() => commissionRateFor("marketplace", 10_001)).toThrow();
    expect(() => commissionRateFor("marketplace", 1.5)).toThrow();
  });
  it("computes commission on room revenue, rounded half away from zero", () => {
    expect(commissionAmount(1_000_000, 800)).toBe(80_000);
    expect(commissionAmount(12_345, 1_000)).toBe(1_235); // 1234.5 → 1235
    expect(commissionAmount(5_000, 0)).toBe(0);
    expect(() => commissionAmount(-1, 800)).toThrow();
  });
});

describe("what the guest pays", () => {
  it("adds service charge then VAT and rounds to whole taka", () => {
    // ৳5,000 room: 10% SC = 500, VAT 15% on 5,500 = 825 → ৳6,325
    expect(stayTotal(500_000, { vatBps: 1500, serviceChargeBps: 1000 })).toEqual({
      roomRevenue: 500_000,
      serviceCharge: 50_000,
      vat: 82_500,
      total: 632_500,
    });
    expect(stayTotal(333_333, { vatBps: 1500, serviceChargeBps: 0 }).total).toBe(383_300);
  });
  it("charges the full total or a share rounded up to whole taka", () => {
    expect(amountDueNow(632_500, "full", 3000)).toBe(632_500);
    expect(amountDueNow(632_500, "partial", 3000)).toBe(189_800); // 1897.50 → ৳1,898
    expect(amountDueNow(100_000, "partial", 1000)).toBe(10_000);
    expect(amountDueNow(150, "partial", 1000)).toBe(100);
    expect(amountDueNow(120, "partial", 9000)).toBe(120); // never above the total
  });
  it("refuses a partial share outside 10%..90%", () => {
    expect(() => amountDueNow(100_000, "partial", 500)).toThrow();
    expect(() => amountDueNow(100_000, "partial", 9500)).toThrow();
    expect(() => amountDueNow(0, "full", 3000)).toThrow();
  });
  it("leaves the balance for the property", () => {
    expect(balanceAtProperty(632_500, 189_800)).toBe(442_700);
    expect(balanceAtProperty(100, 200)).toBe(0);
  });
  it("holds rooms for 30 minutes", () => {
    expect(holdExpiresAt(new Date("2026-12-09T10:00:00Z")).toISOString()).toBe(
      "2026-12-09T10:30:00.000Z",
    );
  });
});

describe("guest booking state", () => {
  it("reads one state from booking and payment", () => {
    expect(
      guestBookingState({ bookingStatus: "tentative", paymentState: "awaiting_payment" }),
    ).toBe("awaiting_payment");
    expect(guestBookingState({ bookingStatus: "cancelled", paymentState: "expired" })).toBe(
      "expired",
    );
    expect(guestBookingState({ bookingStatus: "confirmed", paymentState: "paid" })).toBe(
      "confirmed",
    );
    expect(guestBookingState({ bookingStatus: "checked_out", paymentState: "paid" })).toBe(
      "completed",
    );
    expect(guestBookingState({ bookingStatus: "cancelled", paymentState: "paid" })).toBe(
      "cancelled",
    );
  });
});

describe("search", () => {
  it("normalises places, including Bangla city names", () => {
    expect(normalizePlace("  Cox's   Bazar ")).toBe("coxs bazar");
    expect(normalizePlace("কক্সবাজার")).toBe("coxs bazar");
    expect(normalizePlace("")).toBe("");
  });
  it("matches every word against city, area and name", () => {
    const l = { city: "Cox's Bazar", area: "Kolatoli", name: "Azure Bay Grand Resort" };
    expect(placeMatches("coxs bazar", l)).toBe(true);
    expect(placeMatches("kolatoli", l)).toBe(true);
    expect(placeMatches("কক্সবাজার", l)).toBe(true);
    expect(placeMatches("azure kolatoli", l)).toBe(true);
    expect(placeMatches("sylhet", l)).toBe(false);
    expect(placeMatches("", l)).toBe(true);
  });
  it("puts bookable places first and sorts by price or rating", () => {
    const items = [
      { propertyId: "a", fromPrice: 900, rating: 5, reviewCount: 1, available: true },
      { propertyId: "b", fromPrice: 500, rating: 4.6, reviewCount: 40, available: true },
      { propertyId: "c", fromPrice: 100, rating: 4.9, reviewCount: 10, available: false },
      { propertyId: "d", fromPrice: null, rating: null, reviewCount: 0, available: true },
    ];
    expect(sortListings(items, "price_low").map((x) => x.propertyId)).toEqual(["b", "a", "d", "c"]);
    expect(sortListings(items, "price_high").map((x) => x.propertyId)).toEqual([
      "d",
      "a",
      "b",
      "c",
    ]);
    expect(sortListings(items, "rating").map((x) => x.propertyId)).toEqual(["a", "b", "d", "c"]);
    // Forty 4.6s beat a single 5.
    expect(sortListings(items, "recommended").map((x) => x.propertyId)).toEqual([
      "b",
      "a",
      "d",
      "c",
    ]);
  });
  it("spreads a party over rooms with an adult in each", () => {
    const deluxe = { roomTypeId: "dlx", maxAdults: 2, maxOccupancy: 3 };
    expect(spreadParty([deluxe, deluxe], 3, 1)).toEqual([
      { roomTypeId: "dlx", adults: 2, children: 1 },
      { roomTypeId: "dlx", adults: 1, children: 0 },
    ]);
    expect(spreadParty([deluxe], 3, 0)).toBeNull();
    expect(spreadParty([deluxe, deluxe], 1, 0)).toBeNull();
  });
});
