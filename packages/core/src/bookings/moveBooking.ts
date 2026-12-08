import { addDays, diffDays, eachDate, isIsoDate, type IsoDate } from "../rates/dates";
import type { Paisa } from "../rates/types";
import { findRoomConflict, isRoomBlocked, nightsWithoutInventory } from "./inventory";
import type { BoardContext, BookingLine } from "./types";

/** Where the line was dropped. checkOut defaults to keeping the stay length. */
export type MoveRequest = {
  roomId: string | null;
  checkIn: IsoDate;
  checkOut?: IsoDate;
  /** The answer to "keep or reprice?" when the room type changes. */
  pricing?: "keep" | "reprice";
};

export type MoveRefusal =
  | "booking_closed"
  | "invalid_dates"
  | "arrival_in_past"
  | "arrival_locked"
  | "departure_in_past"
  | "in_house_needs_room"
  | "room_not_found"
  | "room_inactive"
  | "room_out_of_order"
  | "room_occupied"
  | "no_availability";

export type StayPrice = { nightlyRates: Paisa[]; total: Paisa };

export type MoveResult =
  | { kind: "unchanged" }
  | {
      kind: "refused";
      reason: MoveRefusal;
      message: string;
      conflictLineId?: string;
      nights?: IsoDate[];
    }
  | {
      kind: "needs_pricing_decision";
      fromRoomTypeId: string;
      toRoomTypeId: string;
      keep: StayPrice;
      reprice: StayPrice;
    }
  | {
      kind: "ok";
      line: BookingLine;
      changed: { room: boolean; dates: boolean; roomType: boolean };
      previousTotal: Paisa;
      total: Paisa;
    };

const MESSAGES: Record<MoveRefusal, string> = {
  booking_closed: "This booking is checked out, cancelled or a no-show and can no longer be moved.",
  invalid_dates: "Departure must be after arrival.",
  arrival_in_past: "Arrival cannot be moved into the past.",
  arrival_locked: "The guest is already checked in, so the arrival date cannot change.",
  departure_in_past: "A checked-in stay cannot end before today.",
  in_house_needs_room: "A checked-in guest must stay in a room.",
  room_not_found: "That room does not exist.",
  room_inactive: "That room is not in use.",
  room_out_of_order: "That room is out of order for part of the stay.",
  room_occupied: "That room is already taken for part of the stay.",
  no_availability: "No room of this type is free for part of the stay.",
};

const refuse = (
  reason: MoveRefusal,
  extra: { conflictLineId?: string; nights?: IsoDate[] } = {},
): MoveResult => ({ kind: "refused", reason, message: MESSAGES[reason], ...extra });

const sum = (values: Paisa[]): Paisa => values.reduce((total, value) => total + value, 0);

/** Same total per night: keeps the array when the length is unchanged, else spreads the average. */
export const keepNightlyRates = (previous: Paisa[], nights: number): Paisa[] => {
  if (nights === previous.length) return [...previous];
  if (previous.length === 0) return Array.from({ length: nights }, () => 0);
  const average = Math.round(sum(previous) / previous.length);
  return Array.from({ length: nights }, () => average);
};

const quoteNightlyRates = (
  roomTypeId: string,
  checkIn: IsoDate,
  checkOut: IsoDate,
  priceFor: BoardContext["priceFor"],
): Paisa[] => eachDate(checkIn, checkOut).map((date) => priceFor(roomTypeId, date));

const priceOf = (nightlyRates: Paisa[]): StayPrice => ({ nightlyRates, total: sum(nightlyRates) });

/**
 * Validates a drag on the board and returns the new line, a refusal, or the
 * keep/reprice question. Pure: the API runs it inside the write transaction
 * and the database exclusion constraint stays the final word on clashes.
 *
 * Pricing:
 * - room type changes: the caller must answer keep or reprice
 * - same type, new dates: a deal price is kept per night; a quoted price follows the rate table
 * - same type, same dates (room swap): price unchanged
 */
export const moveBooking = (
  line: BookingLine,
  request: MoveRequest,
  context: BoardContext,
): MoveResult => {
  if (
    line.bookingStatus !== "tentative" &&
    line.bookingStatus !== "confirmed" &&
    line.bookingStatus !== "checked_in"
  ) {
    return refuse("booking_closed");
  }

  const checkIn = request.checkIn;
  if (!isIsoDate(checkIn)) return refuse("invalid_dates");
  const checkOut = request.checkOut ?? addDays(checkIn, diffDays(line.checkIn, line.checkOut));
  if (!isIsoDate(checkOut) || checkOut <= checkIn) return refuse("invalid_dates");

  const datesChanged = checkIn !== line.checkIn || checkOut !== line.checkOut;
  const roomChanged = request.roomId !== line.roomId;
  if (!datesChanged && !roomChanged) return { kind: "unchanged" };

  const inHouse = line.bookingStatus === "checked_in";
  if (inHouse) {
    if (checkIn !== line.checkIn) return refuse("arrival_locked");
    if (checkOut < context.today) return refuse("departure_in_past");
    if (request.roomId === null) return refuse("in_house_needs_room");
  } else if (checkIn !== line.checkIn && checkIn < context.today) {
    return refuse("arrival_in_past");
  }

  let roomTypeId = line.roomTypeId;
  if (request.roomId !== null) {
    const room = context.rooms.find((candidate) => candidate.id === request.roomId);
    if (!room) return refuse("room_not_found");
    if (!room.isActive) return refuse("room_inactive");
    roomTypeId = room.roomTypeId;

    // An in-house guest's past nights are history; only the nights still ahead must fit.
    const fitFrom = inHouse && context.today > checkIn ? context.today : checkIn;
    if (fitFrom < checkOut) {
      const ahead = { checkIn: fitFrom, checkOut };
      if (isRoomBlocked(room.id, ahead.checkIn, ahead.checkOut, context.blocks)) {
        return refuse("room_out_of_order");
      }
      const conflict = findRoomConflict(room.id, ahead, context.lines, line.id);
      if (conflict) return refuse("room_occupied", { conflictLineId: conflict.id });
    }
  }

  const roomTypeChanged = roomTypeId !== line.roomTypeId;
  if (roomTypeChanged || datesChanged) {
    const fitFrom = inHouse && context.today > checkIn ? context.today : checkIn;
    const short =
      fitFrom < checkOut
        ? nightsWithoutInventory(roomTypeId, { checkIn: fitFrom, checkOut }, context, line.id)
        : [];
    if (short.length > 0) return refuse("no_availability", { nights: short });
  }

  const nights = diffDays(checkIn, checkOut);
  let nightlyRates: Paisa[];
  if (roomTypeChanged) {
    const keep = priceOf(keepNightlyRates(line.nightlyRates, nights));
    const reprice = priceOf(quoteNightlyRates(roomTypeId, checkIn, checkOut, context.priceFor));
    if (!request.pricing) {
      return {
        kind: "needs_pricing_decision",
        fromRoomTypeId: line.roomTypeId,
        toRoomTypeId: roomTypeId,
        keep,
        reprice,
      };
    }
    nightlyRates = request.pricing === "keep" ? keep.nightlyRates : reprice.nightlyRates;
  } else if (datesChanged && line.priceMode === "quoted") {
    nightlyRates = quoteNightlyRates(roomTypeId, checkIn, checkOut, context.priceFor);
  } else {
    nightlyRates = keepNightlyRates(line.nightlyRates, nights);
  }

  const priceMode = roomTypeChanged && request.pricing === "keep" ? "deal" : line.priceMode;
  return {
    kind: "ok",
    line: {
      ...line,
      roomId: request.roomId,
      roomTypeId,
      checkIn,
      checkOut,
      nightlyRates,
      priceMode,
    },
    changed: { room: roomChanged, dates: datesChanged, roomType: roomTypeChanged },
    previousTotal: sum(line.nightlyRates),
    total: sum(nightlyRates),
  };
};
