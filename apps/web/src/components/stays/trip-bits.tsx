import { StatusChip, type StatusTone } from "@resovia/ui";
import type { T } from "@/i18n";
import type { TripState } from "./types";

const TONE: Record<TripState, StatusTone> = {
  awaiting_payment: "warning",
  confirmed: "success",
  checked_in: "info",
  completed: "neutral",
  expired: "neutral",
  cancelled: "danger",
  no_show: "danger",
};

export function TripStateChip({ state, t }: { state: TripState; t: T }) {
  return <StatusChip tone={TONE[state]}>{t(`stays.trips.states.${state}`)}</StatusChip>;
}
