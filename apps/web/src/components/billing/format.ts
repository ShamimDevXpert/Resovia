import { formatTaka, toBanglaDigits } from "@resovia/core/money";

export type Locale = "en" | "bn";

export const taka = (paisa: number, locale: Locale) =>
  formatTaka(paisa, { bangla: locale === "bn" });

/** Digits in the reader's script. */
export const num = (n: number | string, locale: Locale) =>
  locale === "bn" ? toBanglaDigits(String(n)) : String(n);

const intlLocale = (locale: Locale) => (locale === "bn" ? "bn-BD" : "en-GB");

/** "14 Jan 2027" in Dhaka. Accepts an ISO instant or a YYYY-MM-DD day. */
export const day = (value: string, locale: Locale) => {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? new Date(`${value}T12:00:00+06:00`)
    : new Date(value);
  return new Intl.DateTimeFormat(intlLocale(locale), {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Dhaka",
  }).format(d);
};

/** "Dec 2026" from "2026-12". */
export const monthLabel = (ym: string, locale: Locale) =>
  new Intl.DateTimeFormat(intlLocale(locale), {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${ym}-15T00:00:00Z`));

export const pct = (bps: number) => Number((bps / 100).toFixed(2));
