/** A billing write the rules refused. The API maps `code` to a status. */
export type BillingErrorCode =
  | "not_found"
  | "no_subscription"
  | "quote_only"
  | "units_below_usage"
  | "no_change"
  | "invoice_not_open"
  | "amount_out_of_range"
  | "amount_mismatch"
  | "invalid_request"
  | "not_platform_admin";

export class BillingError extends Error {
  readonly code: BillingErrorCode;
  readonly details?: unknown;
  constructor(code: BillingErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = "BillingError";
    this.code = code;
    this.details = details;
  }
}
