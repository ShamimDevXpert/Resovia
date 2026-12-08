import { describe, expect, it } from "vitest";
import { assignAll, assignRoom, rankRooms } from "./assignRoom";
import { chipTone, computeTotals, formatBookingCode, parseBookingCode } from "./display";
import { nightsWithoutInventory, staysOverlap } from "./inventory";
import { keepNightlyRates, moveBooking } from "./moveBooking";
import type { BoardContext, BoardRoom, BookingLine } from "./types";

// 2027-01-04 is a Monday.
const TODAY = "2027-01-04";
const D = (offset: number): string => {
  const ms = Date.parse(`${TODAY}T00:00:00Z`) + offset * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
};

const PRICES: Record<string, number> = { deluxe: 500_000, suite: 1_200_000 };

const room = (id: string, roomTypeId: string, fields: Partial<BoardRoom> = {}): BoardRoom => ({
  id,
  number: id,
  roomTypeId,
  isActive: true,
  floor: Number(id.slice(0, 1)),
  features: [],
  status: "vacant_clean",
  ...fields,
});

const line = (fields: Partial<BookingLine> & Pick<BookingLine, "id">): BookingLine => {
  const checkIn = fields.checkIn ?? D(1);
  const checkOut = fields.checkOut ?? D(3);
  const roomTypeId = fields.roomTypeId ?? "deluxe";
  const nights = Math.round((Date.parse(checkOut) - Date.parse(checkIn)) / 86_400_000);
  return {
    bookingId: `b-${fields.id}`,
    bookingStatus: "confirmed",
    roomTypeId,
    roomId: null,
    checkIn,
    checkOut,
    nightlyRates: Array.from({ length: nights }, () => PRICES[roomTypeId] ?? 0),
    priceMode: "quoted",
    ...fields,
  };
};

const board = (fields: Partial<BoardContext> = {}): BoardContext => ({
  today: TODAY,
  rooms: [
    room("101", "deluxe"),
    room("102", "deluxe"),
    room("103", "deluxe"),
    room("201", "suite"),
  ],
  blocks: [],
  lines: [],
  priceFor: (roomTypeId) => PRICES[roomTypeId] ?? 0,
  ...fields,
});

describe("staysOverlap", () => {
  it("treats check-out day as free for the next arrival", () => {
    expect(staysOverlap({ checkIn: D(0), checkOut: D(2) }, { checkIn: D(2), checkOut: D(3) })).toBe(
      false,
    );
    expect(staysOverlap({ checkIn: D(0), checkOut: D(3) }, { checkIn: D(2), checkOut: D(4) })).toBe(
      true,
    );
  });
});

describe("nightsWithoutInventory", () => {
  it("counts No-room lines and blocks against the room type", () => {
    const context = board({
      blocks: [{ roomId: "101", startDate: D(1), endDate: D(2) }],
      lines: [line({ id: "a", roomId: "102" }), line({ id: "b" })],
    });
    expect(nightsWithoutInventory("deluxe", { checkIn: D(1), checkOut: D(3) }, context)).toEqual([
      D(1),
    ]);
  });

  it("ignores cancelled bookings", () => {
    const context = board({
      lines: ["a", "b", "c"].map((id) => line({ id, bookingStatus: "cancelled" })),
    });
    expect(nightsWithoutInventory("deluxe", { checkIn: D(1), checkOut: D(3) }, context)).toEqual(
      [],
    );
  });
});

describe("moveBooking", () => {
  it("returns unchanged when dropped where it already is", () => {
    const subject = line({ id: "x", roomId: "101" });
    expect(moveBooking(subject, { roomId: "101", checkIn: subject.checkIn }, board()).kind).toBe(
      "unchanged",
    );
  });

  it("moves to another room of the same type without touching the price", () => {
    const subject = line({ id: "x", roomId: "101", priceMode: "quoted" });
    const result = moveBooking(
      subject,
      { roomId: "102", checkIn: subject.checkIn },
      board({ lines: [subject] }),
    );
    expect(result).toMatchObject({
      kind: "ok",
      line: { roomId: "102", nightlyRates: subject.nightlyRates },
      changed: { room: true, dates: false, roomType: false },
    });
  });

  it("keeps the stay length when only the arrival moves", () => {
    const subject = line({ id: "x", roomId: "101", checkIn: D(1), checkOut: D(4) });
    const result = moveBooking(subject, { roomId: "101", checkIn: D(5) }, board());
    expect(result).toMatchObject({ kind: "ok", line: { checkIn: D(5), checkOut: D(8) } });
  });

  it("refuses a room that is out of order during the stay", () => {
    const subject = line({ id: "x", roomId: "101" });
    const context = board({ blocks: [{ roomId: "102", startDate: D(2), endDate: null }] });
    expect(
      moveBooking(subject, { roomId: "102", checkIn: subject.checkIn }, context),
    ).toMatchObject({
      kind: "refused",
      reason: "room_out_of_order",
    });
  });

  it("allows a room whose block ends on the arrival day", () => {
    const subject = line({ id: "x", roomId: "101", checkIn: D(2), checkOut: D(3) });
    const context = board({ blocks: [{ roomId: "102", startDate: D(0), endDate: D(2) }] });
    expect(moveBooking(subject, { roomId: "102", checkIn: D(2) }, context).kind).toBe("ok");
  });

  it("refuses a room already taken and names the clashing line", () => {
    const other = line({ id: "other", roomId: "102", checkIn: D(2), checkOut: D(5) });
    const subject = line({ id: "x", roomId: "101" });
    expect(
      moveBooking(
        subject,
        { roomId: "102", checkIn: subject.checkIn },
        board({ lines: [other, subject] }),
      ),
    ).toMatchObject({ kind: "refused", reason: "room_occupied", conflictLineId: "other" });
  });

  it("refuses changing the arrival of a checked-in stay", () => {
    const subject = line({
      id: "x",
      roomId: "101",
      bookingStatus: "checked_in",
      checkIn: D(-1),
      checkOut: D(2),
    });
    expect(
      moveBooking(subject, { roomId: "101", checkIn: D(0), checkOut: D(3) }, board()),
    ).toMatchObject({
      kind: "refused",
      reason: "arrival_locked",
    });
  });

  it("lets a checked-in stay extend its departure", () => {
    const subject = line({
      id: "x",
      roomId: "101",
      bookingStatus: "checked_in",
      checkIn: D(-1),
      checkOut: D(2),
    });
    const result = moveBooking(subject, { roomId: "101", checkIn: D(-1), checkOut: D(4) }, board());
    expect(result).toMatchObject({ kind: "ok", line: { checkOut: D(4) } });
  });

  it("moves an in-house guest checking only the nights still ahead", () => {
    // 102 was used by someone else last night; the in-house guest only needs it from today.
    const past = line({
      id: "past",
      roomId: "102",
      bookingStatus: "checked_out",
      checkIn: D(-2),
      checkOut: D(0),
    });
    const pastActive = line({ id: "pastActive", roomId: "102", checkIn: D(-2), checkOut: D(0) });
    const subject = line({
      id: "x",
      roomId: "101",
      bookingStatus: "checked_in",
      checkIn: D(-2),
      checkOut: D(2),
    });
    const result = moveBooking(
      subject,
      { roomId: "102", checkIn: D(-2), checkOut: D(2) },
      board({ lines: [past, pastActive, subject] }),
    );
    expect(result.kind).toBe("ok");
  });

  it("refuses sending an in-house guest to the No room lane", () => {
    const subject = line({
      id: "x",
      roomId: "101",
      bookingStatus: "checked_in",
      checkIn: D(-1),
      checkOut: D(2),
    });
    expect(moveBooking(subject, { roomId: null, checkIn: D(-1) }, board())).toMatchObject({
      kind: "refused",
      reason: "in_house_needs_room",
    });
  });

  it("refuses moving a future arrival into the past", () => {
    const subject = line({ id: "x", roomId: "101" });
    expect(moveBooking(subject, { roomId: "101", checkIn: D(-1) }, board())).toMatchObject({
      kind: "refused",
      reason: "arrival_in_past",
    });
  });

  it("refuses checked-out and cancelled bookings", () => {
    for (const bookingStatus of ["checked_out", "cancelled", "no_show"] as const) {
      const subject = line({ id: "x", roomId: "101", bookingStatus });
      expect(
        moveBooking(subject, { roomId: "102", checkIn: subject.checkIn }, board()),
      ).toMatchObject({
        reason: "booking_closed",
      });
    }
  });

  it("refuses departure on or before arrival", () => {
    const subject = line({ id: "x", roomId: "101" });
    expect(
      moveBooking(subject, { roomId: "101", checkIn: D(3), checkOut: D(3) }, board()),
    ).toMatchObject({
      reason: "invalid_dates",
    });
    expect(moveBooking(subject, { roomId: "101", checkIn: "2027-02-30" }, board())).toMatchObject({
      reason: "invalid_dates",
    });
  });

  it("refuses unknown and inactive rooms", () => {
    const subject = line({ id: "x", roomId: "101" });
    const context = board({
      rooms: [room("101", "deluxe"), room("104", "deluxe", { isActive: false })],
    });
    expect(
      moveBooking(subject, { roomId: "999", checkIn: subject.checkIn }, context),
    ).toMatchObject({
      reason: "room_not_found",
    });
    expect(
      moveBooking(subject, { roomId: "104", checkIn: subject.checkIn }, context),
    ).toMatchObject({
      reason: "room_inactive",
    });
  });

  it("refuses new dates when the No room lane already holds every room", () => {
    const fillers = ["a", "b", "c"].map((id) => line({ id, checkIn: D(5), checkOut: D(6) }));
    const subject = line({ id: "x", checkIn: D(1), checkOut: D(2) });
    expect(
      moveBooking(
        subject,
        { roomId: null, checkIn: D(5) },
        board({ lines: [...fillers, subject] }),
      ),
    ).toMatchObject({ kind: "refused", reason: "no_availability", nights: [D(5)] });
  });

  it("asks keep or reprice when the room type changes", () => {
    const subject = line({ id: "x", roomId: "101", checkIn: D(1), checkOut: D(3) });
    expect(moveBooking(subject, { roomId: "201", checkIn: D(1) }, board())).toEqual({
      kind: "needs_pricing_decision",
      fromRoomTypeId: "deluxe",
      toRoomTypeId: "suite",
      keep: { nightlyRates: [500_000, 500_000], total: 1_000_000 },
      reprice: { nightlyRates: [1_200_000, 1_200_000], total: 2_400_000 },
    });
  });

  it("applies keep as a deal price and reprice from the rate table", () => {
    const subject = line({ id: "x", roomId: "101", checkIn: D(1), checkOut: D(3) });
    expect(
      moveBooking(subject, { roomId: "201", checkIn: D(1), pricing: "keep" }, board()),
    ).toMatchObject({
      kind: "ok",
      line: { roomTypeId: "suite", priceMode: "deal", nightlyRates: [500_000, 500_000] },
      total: 1_000_000,
    });
    expect(
      moveBooking(subject, { roomId: "201", checkIn: D(1), pricing: "reprice" }, board()),
    ).toMatchObject({
      kind: "ok",
      line: { roomTypeId: "suite", priceMode: "quoted" },
      previousTotal: 1_000_000,
      total: 2_400_000,
    });
  });

  it("reprices quoted stays on new dates but keeps a deal price", () => {
    const priceFor = (_: string, date: string) => (date === D(6) ? 700_000 : 500_000);
    const quoted = line({ id: "q", roomId: "101", checkIn: D(1), checkOut: D(3) });
    const deal = line({
      id: "d",
      roomId: "102",
      checkIn: D(1),
      checkOut: D(3),
      priceMode: "deal",
      nightlyRates: [400_000, 400_000],
    });
    expect(
      moveBooking(quoted, { roomId: "101", checkIn: D(5) }, board({ priceFor })),
    ).toMatchObject({
      line: { nightlyRates: [500_000, 700_000] },
    });
    expect(moveBooking(deal, { roomId: "102", checkIn: D(5) }, board({ priceFor }))).toMatchObject({
      line: { nightlyRates: [400_000, 400_000] },
    });
  });
});

describe("keepNightlyRates", () => {
  it("keeps the array for the same length and spreads the average otherwise", () => {
    expect(keepNightlyRates([100, 200], 2)).toEqual([100, 200]);
    expect(keepNightlyRates([100, 200], 3)).toEqual([150, 150, 150]);
    expect(keepNightlyRates([], 2)).toEqual([0, 0]);
  });
});

describe("assignRoom", () => {
  it("returns null when no room of the type is free", () => {
    const context = board({
      rooms: [room("201", "suite")],
      lines: [line({ id: "a", roomTypeId: "suite", roomId: "201" })],
    });
    expect(assignRoom(line({ id: "x", roomTypeId: "suite" }), context)).toBeNull();
  });

  it("skips out-of-order and taken rooms", () => {
    const context = board({
      blocks: [{ roomId: "101", startDate: D(0), endDate: null }],
      lines: [line({ id: "a", roomId: "102" })],
    });
    expect(rankRooms(line({ id: "x" }), context).map((c) => c.roomId)).toEqual(["103"]);
  });

  it("prefers the room whose gap the stay closes exactly", () => {
    const context = board({
      lines: [
        line({ id: "before", roomId: "103", checkIn: D(-1), checkOut: D(1) }),
        line({ id: "after", roomId: "103", checkIn: D(3), checkOut: D(5) }),
      ],
    });
    const best = assignRoom(line({ id: "x", checkIn: D(1), checkOut: D(3) }), context);
    expect(best).toMatchObject({
      roomId: "103",
      reasons: expect.arrayContaining(["fits_gap_before", "fits_gap_after"]),
    });
  });

  it("avoids leaving a one-night orphan gap", () => {
    const context = board({
      rooms: [room("101", "deluxe"), room("102", "deluxe")],
      lines: [line({ id: "a", roomId: "101", checkIn: D(4), checkOut: D(6) })],
    });
    // A stay D1–D3 in 101 would leave D3 alone before the next guest.
    const ranked = rankRooms(line({ id: "x", checkIn: D(1), checkOut: D(3) }), context);
    expect(ranked.map((c) => c.roomId)).toEqual(["102", "101"]);
    expect(ranked[1]?.reasons).toContain("leaves_orphan_night");
  });

  it("prefers a clean room for an arrival today", () => {
    const context = board({
      rooms: [
        room("101", "deluxe", { status: "vacant_dirty" }),
        room("102", "deluxe", { status: "vacant_clean" }),
      ],
    });
    expect(assignRoom(line({ id: "x", checkIn: TODAY, checkOut: D(2) }), context)).toMatchObject({
      roomId: "102",
      reasons: ["ready_now"],
    });
  });

  it("does not care about today's housekeeping for future arrivals", () => {
    const context = board({
      rooms: [room("101", "deluxe", { status: "vacant_dirty" }), room("102", "deluxe")],
    });
    expect(assignRoom(line({ id: "x", checkIn: D(3), checkOut: D(4) }), context)?.roomId).toBe(
      "101",
    );
  });

  it("follows the guest's preferred room, floor and features", () => {
    const context = board({
      rooms: [
        room("101", "deluxe"),
        room("201", "deluxe", { features: ["quiet"] }),
        room("301", "deluxe", { features: ["quiet", "city_view"] }),
      ],
    });
    const stay = line({ id: "x" });
    expect(assignRoom(stay, context, { features: ["quiet", "city_view"] })?.roomId).toBe("301");
    expect(assignRoom(stay, context, { floor: 2 })?.roomId).toBe("201");
    expect(assignRoom(stay, context, { roomIds: ["101"], features: ["city_view"] })?.roomId).toBe(
      "101",
    );
  });

  it("lets fitting the gap outweigh a preference", () => {
    const context = board({
      rooms: [room("101", "deluxe"), room("201", "deluxe", { features: ["quiet"] })],
      lines: [line({ id: "a", roomId: "101", checkIn: D(-1), checkOut: D(1) })],
    });
    expect(
      assignRoom(line({ id: "x", checkIn: D(1), checkOut: D(2) }), context, { features: ["quiet"] })
        ?.roomId,
    ).toBe("101");
  });

  it("breaks ties on room number, numerically", () => {
    const context = board({ rooms: [room("110", "deluxe"), room("109", "deluxe")] });
    expect(assignRoom(line({ id: "x" }), context)?.roomId).toBe("109");
  });
});

describe("assignAll", () => {
  it("places every No room line it can and reports the rest", () => {
    const context = board({
      rooms: [room("101", "deluxe"), room("102", "deluxe")],
      lines: [
        line({ id: "a", checkIn: D(1), checkOut: D(3) }),
        line({ id: "b", checkIn: D(1), checkOut: D(5) }),
        line({ id: "c", checkIn: D(2), checkOut: D(3) }),
        line({ id: "d", checkIn: D(3), checkOut: D(5) }),
      ],
    });
    const result = assignAll(context);
    expect(result.unassigned).toEqual(["c"]);
    expect(result.assigned.map((a) => a.lineId)).toEqual(["b", "a", "d"]);
    // d closes a's gap exactly, so it follows a into the same room.
    const roomOf = (id: string) => result.assigned.find((a) => a.lineId === id)?.roomId;
    expect(roomOf("d")).toBe(roomOf("a"));
  });

  it("does not mutate the context", () => {
    const lines = [line({ id: "a" })];
    assignAll(board({ lines }));
    expect(lines[0]?.roomId).toBeNull();
  });
});

describe("booking codes", () => {
  it("formats and parses BK codes", () => {
    expect(formatBookingCode(7)).toBe("BK-0007");
    expect(formatBookingCode(12345)).toBe("BK-12345");
    expect(parseBookingCode("bk-0042")).toBe(42);
    expect(parseBookingCode("BK-42")).toBeNull();
    expect(() => formatBookingCode(0)).toThrow(RangeError);
  });
});

describe("computeTotals", () => {
  const lines = [{ nightlyRates: [500_000, 500_000] }, { nightlyRates: [300_000] }];

  it("adds rooms, applies a discount and works out the balance", () => {
    expect(computeTotals(lines, [200_000], { mode: "percent", value: 1000 })).toEqual({
      roomTotal: 1_300_000,
      discount: 130_000,
      total: 1_170_000,
      paid: 200_000,
      balance: 970_000,
      paymentState: "partly_paid",
    });
  });

  it("never discounts below zero", () => {
    expect(computeTotals(lines, [], { mode: "amount", value: 9_999_999 })).toMatchObject({
      total: 0,
      paymentState: "paid",
    });
  });

  it("names the payment state", () => {
    expect(computeTotals(lines, []).paymentState).toBe("unpaid");
    expect(computeTotals(lines, [300_000], null, 300_000).paymentState).toBe("deposit_paid");
    expect(computeTotals(lines, [100_000], null, 300_000).paymentState).toBe("partly_paid");
    expect(computeTotals(lines, [1_300_000]).paymentState).toBe("paid");
    expect(computeTotals(lines, [1_400_000]).paymentState).toBe("overpaid");
  });
});

describe("chipTone", () => {
  const chip = {
    status: "confirmed" as const,
    checkIn: D(1),
    checkOut: D(3),
    priceMode: "quoted" as const,
    balance: 0,
    roomStatus: "vacant_clean" as const,
  };

  it("picks the most urgent tone", () => {
    expect(chipTone(chip, TODAY)).toBe("booked");
    expect(chipTone({ ...chip, status: "tentative" }, TODAY)).toBe("tentative");
    expect(chipTone({ ...chip, priceMode: "deal" }, TODAY)).toBe("deal_price");
    expect(chipTone({ ...chip, status: "checked_in", checkIn: D(-1) }, TODAY)).toBe("in_house");
    expect(chipTone({ ...chip, status: "checked_in", checkIn: D(-1), balance: 1 }, TODAY)).toBe(
      "payment_due",
    );
    expect(chipTone({ ...chip, balance: 1 }, TODAY)).toBe("booked");
    expect(
      chipTone({ ...chip, checkIn: TODAY, roomStatus: "vacant_dirty", balance: 1 }, TODAY),
    ).toBe("needs_cleaning");
  });
});
