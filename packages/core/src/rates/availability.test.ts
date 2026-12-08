import { describe, expect, it, vi } from "vitest";
import {
  AvailabilityRangeError,
  MAX_AVAILABILITY_NIGHTS,
  computeAvailability,
  createGetAvailability,
} from "./availability";
import { addDays, dayOfWeek, eachDate, isIsoDate, todayIn } from "./dates";
import { applyAdjustment } from "./pricing";
import type { AvailabilityInput, RatePlanInput } from "./types";

// 2027-01-01 is a Friday. Bangladesh weekend: Friday (5) and Saturday (6).
const FRI = "2027-01-01";
const SAT = "2027-01-02";
const SUN = "2027-01-03";
const MON = "2027-01-04";
const TUE = "2027-01-05";
const BD_WEEKEND = [5, 6];

const baseInput = (overrides: Partial<AvailabilityInput> = {}): AvailabilityInput => ({
  from: SUN,
  to: TUE,
  weekendDays: BD_WEEKEND,
  roomTypes: [
    { id: "deluxe", name: "Deluxe", baseRate: 500_000, isActive: true },
    { id: "suite", name: "Suite", baseRate: 1_200_000, isActive: true },
  ],
  rooms: [
    { id: "101", roomTypeId: "deluxe", isActive: true },
    { id: "102", roomTypeId: "deluxe", isActive: true },
    { id: "103", roomTypeId: "deluxe", isActive: true },
    { id: "201", roomTypeId: "suite", isActive: true },
  ],
  blocks: [],
  bookings: [],
  ratePlans: [],
  overrides: [],
  ...overrides,
});

const plan = (
  fields: Partial<RatePlanInput> & Pick<RatePlanInput, "id" | "kind">,
): RatePlanInput => ({
  roomTypeId: null,
  startDate: null,
  endDate: null,
  daysOfWeek: [],
  adjustment: { mode: "percent", value: 0 },
  priority: 0,
  isActive: true,
  ...fields,
});

const dayOf = (input: AvailabilityInput, roomTypeId: string, date: string) => {
  const row = computeAvailability(input).find((r) => r.roomTypeId === roomTypeId);
  const day = row?.days.find((d) => d.date === date);
  if (!day) throw new Error(`no cell for ${roomTypeId} on ${date}`);
  return day;
};

describe("dates", () => {
  it("validates real calendar dates only", () => {
    expect(isIsoDate("2027-02-28")).toBe(true);
    expect(isIsoDate("2027-02-29")).toBe(false);
    expect(isIsoDate("2028-02-29")).toBe(true);
    expect(isIsoDate("2027-1-01")).toBe(false);
  });

  it("walks a half-open range across month and year ends", () => {
    expect(eachDate("2026-12-30", "2027-01-02")).toEqual([
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
    ]);
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
  });

  it("gives the business date in the property's time zone", () => {
    const lateUtc = new Date("2026-12-08T19:30:00Z");
    expect(todayIn("Asia/Dhaka", lateUtc)).toBe("2026-12-09");
    expect(todayIn("UTC", lateUtc)).toBe("2026-12-08");
  });

  it("knows 2027-01-01 is a Friday", () => {
    expect(dayOfWeek(FRI)).toBe(5);
  });
});

describe("range", () => {
  it("returns one cell per night, excluding the check-out date", () => {
    const result = computeAvailability(baseInput({ from: SUN, to: TUE }));
    expect(result[0]?.days.map((d) => d.date)).toEqual([SUN, MON]);
  });

  it("rejects an empty or reversed range", () => {
    expect(() => computeAvailability(baseInput({ from: MON, to: MON }))).toThrow(
      AvailabilityRangeError,
    );
    expect(() => computeAvailability(baseInput({ from: TUE, to: MON }))).toThrow(
      AvailabilityRangeError,
    );
  });

  it("rejects malformed dates and over-long ranges", () => {
    expect(() => computeAvailability(baseInput({ from: "2027-13-01", to: TUE }))).toThrow(
      AvailabilityRangeError,
    );
    expect(() =>
      computeAvailability(baseInput({ from: SUN, to: addDays(SUN, MAX_AVAILABILITY_NIGHTS + 1) })),
    ).toThrow(AvailabilityRangeError);
  });
});

describe("inventory counts", () => {
  it("counts every active room as free with no blocks or bookings", () => {
    expect(dayOf(baseInput(), "deluxe", SUN)).toMatchObject({
      total: 3,
      blocked: 0,
      booked: 0,
      free: 3,
      oversold: 0,
    });
  });

  it("leaves out inactive rooms and inactive room types", () => {
    const input = baseInput({
      rooms: [...baseInput().rooms.map((r) => (r.id === "103" ? { ...r, isActive: false } : r))],
      roomTypes: baseInput().roomTypes.map((t) =>
        t.id === "suite" ? { ...t, isActive: false } : t,
      ),
    });
    const result = computeAvailability(input);
    expect(result.map((r) => r.roomTypeId)).toEqual(["deluxe"]);
    expect(result[0]?.days[0]?.total).toBe(2);
  });

  it("reports a type with no rooms as zero, not missing", () => {
    const input = baseInput({ rooms: baseInput().rooms.filter((r) => r.roomTypeId !== "suite") });
    expect(dayOf(input, "suite", SUN)).toMatchObject({ total: 0, free: 0 });
  });
});

describe("out-of-order rooms", () => {
  it("blocks a room only on nights inside [start, end)", () => {
    const input = baseInput({ blocks: [{ roomId: "101", startDate: SUN, endDate: MON }] });
    expect(dayOf(input, "deluxe", SUN)).toMatchObject({ blocked: 1, free: 2 });
    expect(dayOf(input, "deluxe", MON)).toMatchObject({ blocked: 0, free: 3 });
  });

  it("treats an open-ended block as blocked on every later night", () => {
    const input = baseInput({
      blocks: [{ roomId: "102", startDate: "2026-12-01", endDate: null }],
    });
    expect(dayOf(input, "deluxe", SUN).blocked).toBe(1);
    expect(dayOf(input, "deluxe", MON).blocked).toBe(1);
  });

  it("counts a room once when two blocks overlap", () => {
    const input = baseInput({
      blocks: [
        { roomId: "101", startDate: FRI, endDate: TUE },
        { roomId: "101", startDate: SUN, endDate: MON },
      ],
    });
    expect(dayOf(input, "deluxe", SUN).blocked).toBe(1);
  });

  it("affects only the blocked room's type", () => {
    const input = baseInput({ blocks: [{ roomId: "201", startDate: SUN, endDate: TUE }] });
    expect(dayOf(input, "suite", SUN)).toMatchObject({ blocked: 1, free: 0 });
    expect(dayOf(input, "deluxe", SUN)).toMatchObject({ blocked: 0, free: 3 });
  });

  it("ignores blocks on inactive rooms", () => {
    const input = baseInput({
      rooms: baseInput().rooms.map((r) => (r.id === "101" ? { ...r, isActive: false } : r)),
      blocks: [{ roomId: "101", startDate: SUN, endDate: TUE }],
    });
    expect(dayOf(input, "deluxe", SUN)).toMatchObject({ total: 2, blocked: 0, free: 2 });
  });

  it("ends a block that finishes on the check-out date", () => {
    const input = baseInput({ blocks: [{ roomId: "101", startDate: "2026-12-20", endDate: SUN }] });
    expect(dayOf(input, "deluxe", SUN).blocked).toBe(0);
  });
});

describe("bookings", () => {
  it("occupies check-in night but not check-out night", () => {
    const input = baseInput({ bookings: [{ roomTypeId: "deluxe", checkIn: SUN, checkOut: MON }] });
    expect(dayOf(input, "deluxe", SUN)).toMatchObject({ booked: 1, free: 2 });
    expect(dayOf(input, "deluxe", MON)).toMatchObject({ booked: 0, free: 3 });
  });

  it("adds up quantities across bookings", () => {
    const input = baseInput({
      bookings: [
        { roomTypeId: "deluxe", checkIn: FRI, checkOut: TUE, quantity: 2 },
        { roomTypeId: "deluxe", checkIn: SUN, checkOut: TUE },
      ],
    });
    expect(dayOf(input, "deluxe", SUN)).toMatchObject({ booked: 3, free: 0, oversold: 0 });
  });

  it("subtracts both blocks and bookings, and flags oversold instead of going negative", () => {
    const input = baseInput({
      blocks: [{ roomId: "101", startDate: SUN, endDate: TUE }],
      bookings: [{ roomTypeId: "deluxe", checkIn: SUN, checkOut: TUE, quantity: 3 }],
    });
    expect(dayOf(input, "deluxe", SUN)).toMatchObject({
      total: 3,
      blocked: 1,
      booked: 3,
      free: 0,
      oversold: 1,
    });
  });
});

describe("price order: override → seasonal → weekend → base", () => {
  const weekend = plan({
    id: "wknd",
    kind: "weekend",
    adjustment: { mode: "percent", value: 2000 },
  });
  const winter = plan({
    id: "winter",
    kind: "seasonal",
    startDate: "2026-12-15",
    endDate: "2027-01-03",
    adjustment: { mode: "fixed", value: 700_000 },
  });

  it("uses the base rate on a plain weekday", () => {
    expect(dayOf(baseInput(), "deluxe", MON)).toMatchObject({
      price: 500_000,
      priceSource: "base",
    });
  });

  it("applies the weekend rule on the property's weekend days", () => {
    const input = baseInput({ from: FRI, to: MON, ratePlans: [weekend] });
    expect(dayOf(input, "deluxe", FRI)).toMatchObject({ price: 600_000, priceSource: "weekend" });
    expect(dayOf(input, "deluxe", SAT)).toMatchObject({ price: 600_000, priceSource: "weekend" });
    expect(dayOf(input, "deluxe", SUN)).toMatchObject({ price: 500_000, priceSource: "base" });
  });

  it("lets a weekend rule name its own days", () => {
    const thuFri = plan({
      id: "tf",
      kind: "weekend",
      daysOfWeek: [4, 5],
      adjustment: { mode: "amount", value: 50_000 },
    });
    const input = baseInput({ from: "2026-12-31", to: SAT, ratePlans: [thuFri] });
    expect(dayOf(input, "deluxe", "2026-12-31")).toMatchObject({
      price: 550_000,
      priceSource: "weekend",
    });
    expect(dayOf(input, "deluxe", FRI)).toMatchObject({ price: 550_000, priceSource: "weekend" });
  });

  it("respects a weekend rule's validity window", () => {
    const fromSat = plan({ ...weekend, id: "w2", startDate: SAT });
    const input = baseInput({ from: FRI, to: SUN, ratePlans: [fromSat] });
    expect(dayOf(input, "deluxe", FRI).priceSource).toBe("base");
    expect(dayOf(input, "deluxe", SAT).priceSource).toBe("weekend");
  });

  it("seasonal beats weekend, and the season ends on its end date", () => {
    const input = baseInput({ from: FRI, to: MON, ratePlans: [weekend, winter] });
    expect(dayOf(input, "deluxe", FRI)).toMatchObject({ price: 700_000, priceSource: "seasonal" });
    expect(dayOf(input, "deluxe", SAT)).toMatchObject({ price: 700_000, priceSource: "seasonal" });
    expect(dayOf(input, "deluxe", SUN)).toMatchObject({ price: 500_000, priceSource: "base" });
  });

  it("override price beats seasonal and weekend", () => {
    const input = baseInput({
      from: FRI,
      to: SUN,
      ratePlans: [weekend, winter],
      overrides: [
        { roomTypeId: "deluxe", date: FRI, price: 450_000, closed: false, minStay: null },
      ],
    });
    expect(dayOf(input, "deluxe", FRI)).toMatchObject({ price: 450_000, priceSource: "override" });
    expect(dayOf(input, "deluxe", SAT).priceSource).toBe("seasonal");
  });

  it("an override without a price falls through to the next rule", () => {
    const input = baseInput({
      from: FRI,
      to: SAT,
      ratePlans: [weekend],
      overrides: [{ roomTypeId: "deluxe", date: FRI, price: null, closed: false, minStay: 2 }],
    });
    expect(dayOf(input, "deluxe", FRI)).toMatchObject({
      price: 600_000,
      priceSource: "weekend",
      minStay: 2,
    });
  });

  it("an override for one room type leaves the others alone", () => {
    const input = baseInput({
      overrides: [{ roomTypeId: "deluxe", date: SUN, price: 1, closed: true, minStay: 3 }],
    });
    expect(dayOf(input, "suite", SUN)).toMatchObject({
      price: 1_200_000,
      priceSource: "base",
      closed: false,
      minStay: 1,
    });
  });

  it("a room-type rule beats a property-wide rule of equal priority", () => {
    const allTypes = plan({
      id: "a",
      kind: "seasonal",
      startDate: SUN,
      endDate: TUE,
      adjustment: { mode: "fixed", value: 1 },
    });
    const deluxeOnly = plan({
      ...allTypes,
      id: "b",
      roomTypeId: "deluxe",
      adjustment: { mode: "fixed", value: 2 },
    });
    const input = baseInput({ ratePlans: [allTypes, deluxeOnly] });
    expect(dayOf(input, "deluxe", SUN).price).toBe(2);
    expect(dayOf(input, "suite", SUN).price).toBe(1);
  });

  it("higher priority wins between overlapping seasons, whatever the row order", () => {
    const low = plan({
      id: "low",
      kind: "seasonal",
      startDate: SUN,
      endDate: TUE,
      priority: 1,
      adjustment: { mode: "fixed", value: 111 },
    });
    const high = plan({
      ...low,
      id: "high",
      priority: 5,
      adjustment: { mode: "fixed", value: 999 },
    });
    expect(dayOf(baseInput({ ratePlans: [low, high] }), "deluxe", SUN).price).toBe(999);
    expect(dayOf(baseInput({ ratePlans: [high, low] }), "deluxe", SUN).price).toBe(999);
  });

  it("skips inactive rules and rules for other room types", () => {
    const off = plan({ ...winter, id: "off", isActive: false });
    const suiteOnly = plan({ ...winter, id: "s", roomTypeId: "suite" });
    const input = baseInput({ from: FRI, to: SAT, ratePlans: [off, suiteOnly] });
    expect(dayOf(input, "deluxe", FRI).priceSource).toBe("base");
    expect(dayOf(input, "suite", FRI).priceSource).toBe("seasonal");
  });

  it("an open-ended season runs until switched off", () => {
    const open = plan({
      id: "o",
      kind: "seasonal",
      startDate: "2026-06-01",
      adjustment: { mode: "amount", value: -100_000 },
    });
    expect(dayOf(baseInput({ ratePlans: [open] }), "deluxe", MON)).toMatchObject({
      price: 400_000,
      priceSource: "seasonal",
    });
  });
});

describe("closed dates and minimum stay", () => {
  it("marks a night closed without changing counts or price", () => {
    const input = baseInput({
      overrides: [{ roomTypeId: "deluxe", date: SUN, price: null, closed: true, minStay: null }],
    });
    expect(dayOf(input, "deluxe", SUN)).toMatchObject({
      closed: true,
      free: 3,
      price: 500_000,
      priceSource: "base",
    });
    expect(dayOf(input, "deluxe", MON).closed).toBe(false);
  });

  it("can close and reprice the same night", () => {
    const input = baseInput({
      overrides: [{ roomTypeId: "deluxe", date: SUN, price: 900_000, closed: true, minStay: null }],
    });
    expect(dayOf(input, "deluxe", SUN)).toMatchObject({
      closed: true,
      price: 900_000,
      priceSource: "override",
    });
  });

  it("defaults minimum stay to one night and never reports less", () => {
    const input = baseInput({
      overrides: [{ roomTypeId: "deluxe", date: SUN, price: null, closed: false, minStay: 0 }],
    });
    expect(dayOf(input, "deluxe", SUN).minStay).toBe(1);
    expect(dayOf(input, "deluxe", MON).minStay).toBe(1);
  });
});

describe("applyAdjustment", () => {
  it.each([
    [{ mode: "fixed", value: 300_000 } as const, 300_000],
    [{ mode: "amount", value: 25_000 } as const, 525_000],
    [{ mode: "amount", value: -600_000 } as const, 0],
    [{ mode: "percent", value: 1500 } as const, 575_000],
    [{ mode: "percent", value: -1000 } as const, 450_000],
    [{ mode: "percent", value: -20_000 } as const, 0],
  ])("%o on ৳5,000 → %i paisa", (adjustment, expected) => {
    expect(applyAdjustment(500_000, adjustment)).toBe(expected);
  });

  it("rounds percentages to whole paisa", () => {
    expect(applyAdjustment(333, { mode: "percent", value: 1000 })).toBe(366);
  });
});

describe("createGetAvailability", () => {
  it("loads the property once and returns the computed grid", async () => {
    const load = vi.fn(async () => {
      const { from: _f, to: _t, ...rest } = baseInput();
      return rest;
    });
    const getAvailability = createGetAvailability(load);
    const result = await getAvailability("prop-1", SUN, TUE);
    expect(load).toHaveBeenCalledWith("prop-1", SUN, TUE);
    expect(result).toHaveLength(2);
    expect(result[0]?.days).toHaveLength(2);
  });

  it("rejects a bad range before touching the database", async () => {
    const load = vi.fn();
    await expect(createGetAvailability(load)("prop-1", TUE, SUN)).rejects.toThrow(
      AvailabilityRangeError,
    );
    expect(load).not.toHaveBeenCalled();
  });
});
