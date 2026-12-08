import type { IsoDate } from "./dates";

/** Money is integer paisa (100 paisa = 1 Taka). Percentages are basis points. */
export type Paisa = number;

export type RoomStatus = "vacant_clean" | "vacant_dirty" | "occupied" | "out_of_order";

export type RoomTypeInput = {
  id: string;
  name: string;
  baseRate: Paisa;
  isActive: boolean;
};

export type RoomInput = {
  id: string;
  roomTypeId: string;
  isActive: boolean;
};

/** An out-of-order period for one room, half-open [startDate, endDate). Null end = until further notice. */
export type RoomBlockInput = {
  roomId: string;
  startDate: IsoDate;
  endDate: IsoDate | null;
};

/**
 * How a rule turns the base rate into a price.
 * - fixed:   the price is `value` paisa
 * - amount:  base + `value` paisa (negative to lower it)
 * - percent: base adjusted by `value` basis points (+2000 = +20%, -1000 = -10%)
 */
export type Adjustment =
  | { mode: "fixed"; value: Paisa }
  | { mode: "amount"; value: Paisa }
  | { mode: "percent"; value: number };

/** One row of rate_plans. `roomTypeId: null` applies to every room type. */
export type RatePlanInput = {
  id: string;
  kind: "seasonal" | "weekend";
  roomTypeId: string | null;
  /** Seasonal: half-open [startDate, endDate). Weekend: optional validity window. */
  startDate: IsoDate | null;
  endDate: IsoDate | null;
  /** Weekend only. 0 = Sunday … 6 = Saturday. Empty = the property's weekend days. */
  daysOfWeek: number[];
  adjustment: Adjustment;
  /** Higher wins when two rules of the same kind match the same date. */
  priority: number;
  isActive: boolean;
};

/** One row of rate_overrides: a single room type on a single date. */
export type RateOverrideInput = {
  roomTypeId: string;
  date: IsoDate;
  price: Paisa | null;
  closed: boolean;
  minStay: number | null;
};

/** A booked room-night range, half-open [checkIn, checkOut). */
export type BookingInput = {
  roomTypeId: string;
  checkIn: IsoDate;
  checkOut: IsoDate;
  /** Rooms held by this booking line. Defaults to 1. */
  quantity?: number;
};

export type AvailabilityInput = {
  from: IsoDate;
  /** Exclusive: the check-out date. A one-month calendar passes the 1st of next month. */
  to: IsoDate;
  /** Property weekend, 0 = Sunday … 6 = Saturday. Bangladesh default is Friday and Saturday. */
  weekendDays: number[];
  roomTypes: RoomTypeInput[];
  rooms: RoomInput[];
  blocks: RoomBlockInput[];
  bookings: BookingInput[];
  ratePlans: RatePlanInput[];
  overrides: RateOverrideInput[];
};

export type PriceSource = "override" | "seasonal" | "weekend" | "base";

export type AvailabilityDay = {
  date: IsoDate;
  total: number;
  blocked: number;
  booked: number;
  free: number;
  /** Booked + blocked beyond the room count. Zero in a healthy inventory. */
  oversold: number;
  price: Paisa;
  priceSource: PriceSource;
  closed: boolean;
  minStay: number;
};

export type RoomTypeAvailability = {
  roomTypeId: string;
  roomTypeName: string;
  days: AvailabilityDay[];
};
