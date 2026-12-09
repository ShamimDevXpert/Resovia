const DAY_MS = 86_400_000;

/** Add calendar months in UTC, clamping to the last day of a shorter month. */
export function addMonthsUtc(d: Date, months: number): Date {
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + months;
  const day = d.getUTCDate();
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(
    Date.UTC(
      y,
      m,
      Math.min(day, lastDay),
      d.getUTCHours(),
      d.getUTCMinutes(),
      d.getUTCSeconds(),
      d.getUTCMilliseconds(),
    ),
  );
}

export const addDaysUtc = (d: Date, days: number): Date => new Date(d.getTime() + days * DAY_MS);

/** Whole days from a to b, rounded up (a part day counts as a day). */
export const daysBetweenCeil = (a: Date, b: Date): number =>
  Math.max(0, Math.ceil((b.getTime() - a.getTime()) / DAY_MS));

/** YYYY-MM-DD of an instant in a time zone (default Asia/Dhaka). */
export function isoDay(d: Date, timeZone = "Asia/Dhaka"): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}
