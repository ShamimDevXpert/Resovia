import { describe, expect, it } from "vitest";
import {
  addDays,
  clampStay,
  defaultStay,
  initialCart,
  minutesLeft,
  parseReturnUrl,
  quoteCart,
  setCount,
  stayQuery,
  todayInDhaka,
} from "../src/lib/guest";
import type { PropertyResponse, RoomOffer } from "../src/lib/types";

const offer = (id: string, over: Partial<RoomOffer> = {}): RoomOffer => ({
  id,
  name: id,
  description: { en: "", bn: "" },
  imageUrls: [],
  amenities: [],
  maxAdults: 2,
  maxChildren: 1,
  maxOccupancy: 3,
  bedType: null,
  sizeSqm: null,
  fromPrice: 500_000,
  available: true,
  reason: null,
  free: 3,
  minStay: 1,
  nightlyRates: [500_000, 500_000],
  subtotal: 1_000_000,
  fitsParty: true,
  roomsNeeded: 1,
  ...over,
});

const page = (
  rooms: RoomOffer[],
  allowPartial = true,
): Pick<PropertyResponse, "property" | "payment" | "availability"> => ({
  property: {
    name: "Azure Bay",
    type: "hotel",
    address: null,
    city: "Cox's Bazar",
    area: null,
    phone: null,
    checkInTime: "14:00",
    checkOutTime: "12:00",
    vatBps: 1500,
    serviceChargeBps: 1000,
    roundingUnit: 100,
  },
  payment: { allowPartial, depositBps: 3000 },
  availability: { checkIn: "2026-12-20", checkOut: "2026-12-22", nights: 2, rooms },
});

describe("stay dates", () => {
  it("adds days across months and years", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("uses Dhaka's calendar day", () => {
    // 20:00 UTC is 02:00 next day in Dhaka.
    expect(todayInDhaka(new Date("2026-12-09T20:00:00Z"))).toBe("2026-12-10");
  });

  it("defaults to tomorrow, one night, two adults and builds the query", () => {
    const s = defaultStay("2026-12-09");
    expect(s).toEqual({ checkIn: "2026-12-10", nights: 1, adults: 2, children: 0 });
    expect(stayQuery({ ...s, nights: 3 })).toEqual({
      checkIn: "2026-12-10",
      checkOut: "2026-12-13",
      adults: 2,
      children: 0,
    });
  });

  it("keeps a stay inside what the server accepts", () => {
    expect(
      clampStay({ checkIn: "2026-01-01", nights: 99, adults: 0, children: -2 }, "2026-12-09"),
    ).toEqual({ checkIn: "2026-12-09", nights: 30, adults: 1, children: 0 });
  });
});

describe("room cart and price", () => {
  it("starts with the first room that fits and caps counts at what is free", () => {
    const rooms = [offer("a", { available: false }), offer("b", { roomsNeeded: 2 })];
    const cart = initialCart(rooms);
    expect(cart).toEqual({ b: 2 });
    expect(setCount(cart, rooms[1]!, 9)).toEqual({ b: 3 });
    expect(setCount(cart, rooms[1]!, -1)).toEqual({ b: 0 });
  });

  it("prices like the server: service charge, then VAT, then partial share in whole taka", () => {
    const q = quoteCart(page([offer("a")]), { a: 1 }, { adults: 2, children: 0 }, "partial")!;
    // ৳10,000 + 10% service = ৳11,000; +15% VAT = ৳12,650.
    expect(q.total).toBe(1_265_000);
    expect(q.dueNow).toBe(379_500);
    expect(q.rooms).toEqual([{ roomTypeId: "a", adults: 2, children: 0 }]);
  });

  it("charges in full when the property turned partial payment off", () => {
    const q = quoteCart(
      page([offer("a")], false),
      { a: 1 },
      { adults: 2, children: 0 },
      "partial",
    )!;
    expect(q.choice).toBe("full");
    expect(q.dueNow).toBe(q.total);
  });

  it("has no quote when the party does not fit the rooms", () => {
    expect(quoteCart(page([offer("a")]), { a: 2 }, { adults: 1, children: 0 }, "full")).toBeNull();
    expect(quoteCart(page([offer("a")]), {}, { adults: 2, children: 0 }, "full")).toBeNull();
  });
});

describe("payment return", () => {
  const id = "0b9a7d1e-1111-4222-8333-944455556666";
  it("reads the app link and the web link", () => {
    expect(parseReturnUrl(`resovia-guest://trips/${id}?payment=succeeded`)).toEqual({
      bookingId: id,
      outcome: "succeeded",
    });
    expect(parseReturnUrl(`/stays/trips/${id}?payment=cancelled`).outcome).toBe("cancelled");
    expect(parseReturnUrl("resovia-guest://trips/?payment=weird")).toEqual({
      bookingId: null,
      outcome: null,
    });
  });

  it("counts hold minutes down to zero", () => {
    const now = Date.parse("2026-12-09T10:00:00Z");
    expect(minutesLeft("2026-12-09T10:29:01Z", now)).toBe(30);
    expect(minutesLeft("2026-12-09T09:00:00Z", now)).toBe(0);
    expect(minutesLeft(null, now)).toBe(0);
  });
});
