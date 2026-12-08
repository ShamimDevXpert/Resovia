/**
 * Calendar-date helpers. Dates are ISO strings (YYYY-MM-DD) with no time
 * zone: a "date" is a hotel night in the property's own calendar. All maths
 * runs in UTC so the server's zone can never shift a night.
 */
export type IsoDate = string;

/** Bangladesh weekend: Friday and Saturday (0 = Sunday … 6 = Saturday). */
export const BD_WEEKEND_DAYS: readonly number[] = [5, 6];

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

export const isIsoDate = (value: string): value is IsoDate => {
  if (!ISO_DATE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};

const toUtcMs = (date: IsoDate): number => Date.parse(`${date}T00:00:00Z`);

export const addDays = (date: IsoDate, days: number): IsoDate =>
  new Date(toUtcMs(date) + days * DAY_MS).toISOString().slice(0, 10);

/** Nights between two dates; negative when `to` is before `from`. */
export const diffDays = (from: IsoDate, to: IsoDate): number =>
  Math.round((toUtcMs(to) - toUtcMs(from)) / DAY_MS);

/** 0 = Sunday … 6 = Saturday. */
export const dayOfWeek = (date: IsoDate): number => new Date(toUtcMs(date)).getUTCDay();

/** Every date in the half-open range [from, to). */
export const eachDate = (from: IsoDate, to: IsoDate): IsoDate[] => {
  const nights = diffDays(from, to);
  return Array.from({ length: Math.max(0, nights) }, (_, i) => addDays(from, i));
};

/**
 * True when `date` falls in [start, end). A null end means open-ended.
 * ISO strings compare correctly as plain strings.
 */
export const isWithin = (date: IsoDate, start: IsoDate, end: IsoDate | null): boolean =>
  date >= start && (end === null || date < end);

/** The calendar date right now in an IANA time zone (a property's business date). */
export const todayIn = (timeZone: string, now: Date = new Date()): IsoDate =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
