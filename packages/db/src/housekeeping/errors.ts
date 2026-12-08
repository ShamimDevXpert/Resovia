/** A housekeeping or maintenance write the rules refused. The API maps `code` to a status. */
export type HkErrorCode =
  | "not_found"
  | "invalid_request"
  | "stale_version"
  | "transition_refused"
  | "checklist_incomplete"
  | "open_task_exists"
  | "not_your_task"
  | "room_already_blocked"
  | "room_occupied"
  | "not_assignable";

export class HkError extends Error {
  readonly code: HkErrorCode;
  readonly details?: unknown;
  constructor(code: HkErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = "HkError";
    this.code = code;
    this.details = details;
  }
}
