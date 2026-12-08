import { CASH_CATEGORY_LABELS, type CashCategory } from "@resovia/core/cashbox";
import { formatTaka } from "@resovia/core/money";

type Locale = "en" | "bn";

/** The front desk drawer is named in the reader's language; outlet drawers keep the outlet name. */
export const drawerName = (
  box: { kind: "front_desk" | "restaurant"; name: string },
  frontDeskLabel: string,
) => (box.kind === "front_desk" ? frontDeskLabel : box.name);

export const taka = (paisa: number, locale: Locale) =>
  formatTaka(paisa, { bangla: locale === "bn" });

/** "+৳2,500" / "−৳850" */
export const signedTaka = (paisa: number, locale: Locale) =>
  `${paisa < 0 ? "−" : paisa > 0 ? "+" : ""}${taka(Math.abs(paisa), locale)}`;

export const categoryLabel = (c: CashCategory, locale: Locale) => CASH_CATEGORY_LABELS[c][locale];

const intlLocale = (locale: Locale) => (locale === "bn" ? "bn-BD" : "en-GB");

/** Clock time in the property's time zone: "8:02 am". */
export const clock = (iso: string, timeZone: string, locale: Locale) =>
  new Intl.DateTimeFormat(intlLocale(locale), {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone,
  }).format(new Date(iso));

/** Date and time in the property's time zone: "10 Nov, 8:02 am". */
export const dateTime = (iso: string, timeZone: string, locale: Locale) =>
  new Intl.DateTimeFormat(intlLocale(locale), {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone,
  }).format(new Date(iso));

/** A business date (YYYY-MM-DD): "10 Nov 2026". */
export const businessDay = (date: string, locale: Locale) =>
  new Intl.DateTimeFormat(intlLocale(locale), {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));
