export type AiErrorCode =
  | "not_found"
  | "invalid_request"
  | "forbidden"
  | "transition_refused"
  | "not_ready"
  | "stale_version"
  | "limit_reached";

/** A request the AI rules refused. The API maps `code` to a status. */
export class AiError extends Error {
  readonly code: AiErrorCode;
  readonly details?: unknown;
  constructor(code: AiErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = "AiError";
    this.code = code;
    this.details = details;
  }
}
