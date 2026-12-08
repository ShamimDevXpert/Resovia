import { nightsWithoutInventory, rankRooms, type GuestPreference } from "@resovia/core/bookings";
import { diffDays, eachDate, isIsoDate, type IsoDate } from "@resovia/core/rates";
import type { Tx } from "../client";
import { loadBoardContext, propertyToday, windowAround } from "./context";
import { MAX_STAY_NIGHTS } from "./create";
import { BookingError } from "./errors";

/**
 * What the New booking and Walk-in drawers show while the user picks dates
 * and a room type: price per night, free count, closed nights and the best
 * rooms with the reasons they were chosen.
 */
export const quoteStay = async (
  tx: Tx,
  input: {
    propertyId: string;
    roomTypeId: string;
    checkIn: IsoDate;
    checkOut: IsoDate;
    preference?: GuestPreference;
  },
  now?: Date,
) => {
  if (!isIsoDate(input.checkIn) || !isIsoDate(input.checkOut) || input.checkOut <= input.checkIn) {
    throw new BookingError("invalid_request", "Departure must be after arrival.");
  }
  if (diffDays(input.checkIn, input.checkOut) > MAX_STAY_NIGHTS) {
    throw new BookingError("invalid_request", `A stay is limited to ${MAX_STAY_NIGHTS} nights.`);
  }
  const today = await propertyToday(tx, input.propertyId, now);
  const stay = { checkIn: input.checkIn, checkOut: input.checkOut };
  const window = windowAround([stay]);
  const board = await loadBoardContext(tx, input.propertyId, window.from, window.to, today);
  const days = board.availability.find((a) => a.roomTypeId === input.roomTypeId)?.days ?? [];
  const nights = eachDate(input.checkIn, input.checkOut);
  const inStay = days.filter((d) => nights.includes(d.date));
  const nightlyRates = nights.map((date) => board.priceFor(input.roomTypeId, date));
  const numberOf = new Map(board.rooms.map((r) => [r.id, r.number]));

  return {
    today,
    nights: nights.length,
    nightlyRates,
    subtotal: nightlyRates.reduce((a, b) => a + b, 0),
    free: inStay.length ? Math.min(...inStay.map((d) => d.free)) : 0,
    closedNights: inStay.filter((d) => d.closed).map((d) => d.date),
    minStay: inStay[0]?.minStay ?? 1,
    soldOutNights: nightsWithoutInventory(input.roomTypeId, stay, board),
    rooms: rankRooms(
      { id: "quote", roomTypeId: input.roomTypeId, ...stay },
      board,
      input.preference,
    ).map((c) => ({ ...c, number: numberOf.get(c.roomId) ?? "" })),
  };
};
