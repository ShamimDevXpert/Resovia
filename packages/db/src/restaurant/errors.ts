/** A restaurant write the rules refused. The API maps `code` to a status. */
export type RestaurantErrorCode =
  | "not_found"
  | "invalid_request"
  | "stale_version"
  | "transition_refused"
  | "approval_required"
  | "table_busy"
  | "table_closed"
  | "not_in_house"
  | "folio_closed"
  | "item_unavailable"
  | "awaiting_approval"
  | "nothing_to_settle"
  | "qr_disabled"
  | "too_many_pending"
  | "in_use";

export class RestaurantError extends Error {
  readonly code: RestaurantErrorCode;
  readonly details?: unknown;
  constructor(code: RestaurantErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = "RestaurantError";
    this.code = code;
    this.details = details;
  }
}
