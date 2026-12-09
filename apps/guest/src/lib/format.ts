import { formatTaka } from "@resovia/core/money";
import type { Locale } from "./i18n/translate";

export const taka = (paisa: number, locale: Locale) =>
  formatTaka(paisa, { bangla: locale === "bn" });

/** "Tue 9 Dec" for an ISO date (YYYY-MM-DD), read as a calendar day. */
export const shortDate = (date: string, locale: Locale) =>
  new Intl.DateTimeFormat(locale === "bn" ? "bn-BD" : "en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));

export const dateTime = (iso: string, locale: Locale) =>
  new Intl.DateTimeFormat(locale === "bn" ? "bn-BD" : "en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Dhaka",
  }).format(new Date(iso));

export const nightsBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
