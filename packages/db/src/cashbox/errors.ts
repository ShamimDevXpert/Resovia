/** A cashbox write the rules or the database refused. The API maps `code` to a status. */
export type CashboxErrorCode =
  | "not_found"
  | "cashbox_not_open"
  | "already_open"
  | "session_closed"
  | "invalid_request"
  | "insufficient_cash"
  | "already_reversed"
  | "not_reversible"
  | "approval_required"
  | "pin_invalid"
  | "pin_locked"
  | "not_approver";

export class CashboxError extends Error {
  readonly code: CashboxErrorCode;
  readonly details?: unknown;
  constructor(code: CashboxErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = "CashboxError";
    this.code = code;
    this.details = details;
  }
}

/** Walks drizzle's error causes for a Postgres error code / constraint name. */
export const pgError = (err: unknown): { code?: string; constraint?: string } | null => {
  for (let e = err as { code?: string; constraint?: string; cause?: unknown } | undefined; e;) {
    if (typeof e.code === "string" && /^[0-9A-Z]{5}$/.test(e.code)) return e;
    e = e.cause as typeof e;
  }
  return null;
};
