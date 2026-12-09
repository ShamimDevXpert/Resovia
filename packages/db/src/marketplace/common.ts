import { randomBytes } from "node:crypto";

export type MarketplaceErrorCode =
  | "not_found"
  | "invalid_request"
  | "not_listed"
  | "website_not_live"
  | "booking_refused"
  | "phone_required"
  | "hold_expired"
  | "already_paid"
  | "payment_closed"
  | "amount_mismatch";

/** A marketplace rule refused the request. The API maps codes to HTTP statuses. */
export class MarketplaceError extends Error {
  constructor(
    readonly code: MarketplaceErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "MarketplaceError";
  }
}

/** Bookings, payments and commission rows written by the marketplace carry this actor. */
export const MARKETPLACE_ACTOR = "system:marketplace";

/** Gateway transaction id: "MP" + 20 base-36 characters (SSLCommerz allows up to 30). */
export const newGuestTranId = () => {
  const bytes = randomBytes(16);
  let out = "";
  for (const b of bytes) out += (b % 36).toString(36);
  return `MP${out.slice(0, 20).toUpperCase()}`;
};

export type ListingRef = { tenantId: string; propertyId: string };
export type GuestBookingRef = { tenantId: string; propertyId: string; bookingId: string };
