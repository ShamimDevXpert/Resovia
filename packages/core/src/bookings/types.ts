import type { IsoDate } from "../rates/dates";
import type { Paisa, RoomBlockInput, RoomStatus } from "../rates/types";

export type BookingStatus =
  "tentative" | "confirmed" | "checked_in" | "checked_out" | "cancelled" | "no_show";

export type BookingSource =
  "direct" | "walk_in" | "phone" | "website" | "ota" | "agent" | "corporate" | "marketplace";

/** "quoted" follows the rate table; "deal" is a price agreed by hand and kept on moves. */
export type PriceMode = "quoted" | "deal";

/** One row of booking_rooms as the rules need it. Half-open stay [checkIn, checkOut). */
export type BookingLine = {
  id: string;
  bookingId: string;
  bookingStatus: BookingStatus;
  roomTypeId: string;
  /** null = the "No room" lane. */
  roomId: string | null;
  checkIn: IsoDate;
  checkOut: IsoDate;
  /** One price per night, in stay order. */
  nightlyRates: Paisa[];
  priceMode: PriceMode;
};

/** A room as assignment and move rules see it. */
export type BoardRoom = {
  id: string;
  /** Display number, also the final tie-break ("101" before "102"). */
  number: string;
  roomTypeId: string;
  isActive: boolean;
  floor: number | null;
  features: string[];
  status: RoomStatus;
};

/** Everything around the line being moved or assigned. `lines` may include the line itself; it is skipped by id. */
export type BoardContext = {
  today: IsoDate;
  rooms: BoardRoom[];
  blocks: RoomBlockInput[];
  lines: BookingLine[];
  /** Rate-table price for a room type on a night (getAvailability's `price`). */
  priceFor: (roomTypeId: string, date: IsoDate) => Paisa;
};

/** Statuses that hold inventory. */
export const HOLDS_INVENTORY: ReadonlySet<BookingStatus> = new Set([
  "tentative",
  "confirmed",
  "checked_in",
]);
