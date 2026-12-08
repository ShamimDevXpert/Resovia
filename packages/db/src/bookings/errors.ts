/** A booking write the database or the rules refused. The API maps `code` to a status. */
export type BookingErrorCode =
  | "room_unavailable"
  | "no_availability"
  | "dates_closed"
  | "min_stay"
  | "stale_version"
  | "invalid_request"
  | "promo_invalid"
  | "not_found"
  | "transition_refused"
  // 0005 front desk and payments
  | "room_not_ready"
  | "balance_due"
  | "refund_due"
  | "cashbox_closed"
  | "insufficient_cash"
  | "not_refundable"
  | "already_reversed"
  | "folio_closed"
  | "forbidden";

export class BookingError extends Error {
  readonly code: BookingErrorCode;
  readonly details?: unknown;
  constructor(code: BookingErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = "BookingError";
    this.code = code;
    this.details = details;
  }
}

/** Postgres exclusion_violation (23P01) on booking_rooms_no_double_booking, wherever drizzle wrapped it. */
export const isDoubleBooking = (err: unknown): boolean => {
  for (let e = err as { code?: string; constraint?: string; cause?: unknown } | undefined; e;) {
    if (e.code === "23P01") return true;
    e = e.cause as typeof e;
  }
  return false;
};

export const ROOM_UNAVAILABLE_MESSAGE = "This room is no longer available for those dates.";
