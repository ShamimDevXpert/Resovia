import { formatTaka } from "@resovia/ui";
import type { Locale } from "@/i18n";

const DAY_MS = 86_400_000;

export const addDays = (date: string, days: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

export const diffDays = (from: string, to: string): number =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

export const eachDate = (from: string, to: string): string[] =>
  Array.from({ length: Math.max(0, diffDays(from, to)) }, (_, i) => addDays(from, i));

const intl = (locale: Locale) => (locale === "bn" ? "bn-BD" : "en-GB");

/** "Mon", "09 Dec" style parts for the calendar header (UTC, so a night never shifts). */
export const dayParts = (date: string, locale: Locale) => {
  const d = new Date(`${date}T00:00:00Z`);
  return {
    weekday: new Intl.DateTimeFormat(intl(locale), { weekday: "short", timeZone: "UTC" }).format(d),
    day: new Intl.DateTimeFormat(intl(locale), {
      day: "2-digit",
      month: "short",
      timeZone: "UTC",
    }).format(d),
  };
};

export const formatDate = (date: string, locale: Locale) =>
  new Intl.DateTimeFormat(intl(locale), {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));

export const formatDateTime = (iso: string, locale: Locale, timeZone = "Asia/Dhaka") =>
  new Intl.DateTimeFormat(intl(locale), {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone,
  }).format(new Date(iso));

/** Taka with South Asian grouping; Bangla digits in Bangla. */
export const money = (paisa: number, locale: Locale) =>
  formatTaka(paisa, { bangla: locale === "bn" });
