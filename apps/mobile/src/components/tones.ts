import type { Tone } from "../lib/theme";
import type { BookingStatus, HkStatus, TableState } from "../lib/types";

/** Status colours, shared by list and detail screens. */
export const HK_TONE: Record<HkStatus, Tone> = {
  pending: "neutral",
  assigned: "info",
  cleaning: "warning",
  awaiting_inspection: "accent",
  ready: "success",
  cancelled: "neutral",
};

export const TABLE_TONE: Record<TableState, Tone> = {
  free: "neutral",
  queued: "info",
  preparing: "warning",
  served: "success",
  needs_approval: "accent",
  closed: "neutral",
};

export const BOOKING_TONE: Record<BookingStatus, Tone> = {
  tentative: "neutral",
  confirmed: "info",
  checked_in: "success",
  checked_out: "neutral",
  cancelled: "neutral",
  no_show: "danger",
};
