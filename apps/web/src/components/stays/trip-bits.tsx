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

const intl = (locale: "en" | "bn") => (locale === "bn" ? "bn-BD" : "en-GB");

/** Server-safe date formatting for the stays pages (comms/shared is a client module). */
export const fmtDate = (date: string, locale: "en" | "bn") =>
  new Intl.DateTimeFormat(intl(locale), {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));

export const fmtDateTime = (iso: string, locale: "en" | "bn", timeZone = "Asia/Dhaka") =>
  new Intl.DateTimeFormat(intl(locale), {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
  }).format(new Date(iso));
