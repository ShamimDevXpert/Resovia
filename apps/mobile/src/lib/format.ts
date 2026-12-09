import { formatTaka } from "@resovia/core/money";
import type { Locale } from "./i18n/translate";

export const taka = (paisa: number, locale: Locale) =>
  formatTaka(paisa, { bangla: locale === "bn" });

/** "HH:MM" in the property's time zone. */
export const clockIn = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone,
  }).format(new Date(iso));

/** "Tue 9 Dec" for an ISO date (YYYY-MM-DD), read as a calendar day. */
export const shortDate = (date: string, locale: Locale) =>
  new Intl.DateTimeFormat(locale === "bn" ? "bn-BD" : "en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));

export const nightsBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
