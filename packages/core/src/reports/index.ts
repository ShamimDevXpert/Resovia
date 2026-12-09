import { addDays, diffDays, type IsoDate } from "../rates/dates";

/*
 * Reports v1: the pure maths. Loading lives in packages/db/src/reports.
 * Money is integer paisa; occupancy is basis points (85.5% = 8550).
 */

/** A report covers at most this many days. */
export const MAX_REPORT_DAYS = 366;

export const REPORT_KINDS = ["occupancy", "revenue", "payments", "cashbox", "pos-items"] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];
export const isReportKind = (v: string): v is ReportKind =>
  (REPORT_KINDS as readonly string[]).includes(v);

export class ReportRangeError extends Error {}

/** Validates and orders a from/to pair (both inclusive). */
export const reportRange = (from: IsoDate, to: IsoDate): { from: IsoDate; to: IsoDate } => {
  const [a, b] = from <= to ? [from, to] : [to, from];
  if (diffDays(a, b) + 1 > MAX_REPORT_DAYS) {
    throw new ReportRangeError(`A report covers at most ${MAX_REPORT_DAYS} days.`);
  }
  return { from: a, to: b };
};

/** Every date from `from` to `to`, both included. */
export const datesInclusive = (from: IsoDate, to: IsoDate): IsoDate[] =>
  Array.from({ length: diffDays(from, to) + 1 }, (_, i) => addDays(from, i));

/** Integer division rounding half up (for non-negative numerators). */
const divRound = (a: number, b: number) => (b === 0 ? 0 : Math.floor((2 * a + b) / (2 * b)));

/**
 * Occupancy, ADR and RevPAR for a set of nights.
 * - occupancy = rooms sold / rooms available
 * - ADR = room revenue / rooms sold
 * - RevPAR = room revenue / rooms available (= ADR × occupancy)
 */
export const roomKpis = (input: { available: number; sold: number; revenue: number }) => ({
  occupancyBps: divRound(input.sold * 10_000, input.available),
  adrPaisa: divRound(input.revenue, input.sold),
  revparPaisa: divRound(input.revenue, input.available),
});

/**
 * Spread a booking-level discount over its nights in proportion to each
 * night's rate (largest remainder), so per-night revenue sums back to the
 * booking's room total minus its discount exactly.
 */
export const prorateDiscount = (rates: readonly number[], discount: number): number[] => {
  const total = rates.reduce((a, b) => a + b, 0);
  if (discount <= 0 || total <= 0) return rates.map(() => 0);
  const capped = Math.min(discount, total);
  const raw = rates.map((r) => (r * capped) / total);
  const shares = raw.map(Math.floor);
  let left = capped - shares.reduce((a, b) => a + b, 0);
  const order = raw
    .map((r, i) => ({ i, frac: r - Math.floor(r) }))
    .sort((x, y) => y.frac - x.frac || x.i - y.i);
  for (const { i } of order) {
    if (left <= 0) break;
    shares[i]! += 1;
    left -= 1;
  }
  return shares;
};

/** One sold room night, after the booking discount share. */
export type SoldNight = {
  date: IsoDate;
  bookingId: string;
  source: string;
  roomTypeId: string;
  revenue: number;
};

export type NightRow = {
  bookingId: string;
  source: string;
  roomTypeId: string;
  checkIn: IsoDate;
  nightlyRates: readonly number[];
};

/**
 * Expand stay lines into sold nights, with each booking's discount spread over
 * all its nights (across every room of the booking), then keep the nights in
 * [from, to].
 */
export const soldNights = (
  lines: readonly NightRow[],
  discounts: ReadonlyMap<string, number>,
  from: IsoDate,
  to: IsoDate,
): SoldNight[] => {
  const byBooking = new Map<string, { line: NightRow; i: number }[]>();
  for (const line of lines) {
    const list = byBooking.get(line.bookingId) ?? [];
    line.nightlyRates.forEach((_, i) => list.push({ line, i }));
    byBooking.set(line.bookingId, list);
  }
  const out: SoldNight[] = [];
  for (const [bookingId, nights] of byBooking) {
    const shares = prorateDiscount(
      nights.map((n) => n.line.nightlyRates[n.i]!),
      discounts.get(bookingId) ?? 0,
    );
    nights.forEach((n, k) => {
      const date = addDays(n.line.checkIn, n.i);
      if (date < from || date > to) return;
      out.push({
        date,
        bookingId,
        source: n.line.source,
        roomTypeId: n.line.roomTypeId,
        revenue: n.line.nightlyRates[n.i]! - shares[k]!,
      });
    });
  }
  return out;
};

export type OccupancyDay = {
  date: IsoDate;
  available: number;
  sold: number;
  revenue: number;
  occupancyBps: number;
  adrPaisa: number;
  revparPaisa: number;
};

/** Per-day KPIs plus the range total. `available(date)` = active rooms minus blocked ones. */
export const occupancyByDay = (
  dates: readonly IsoDate[],
  available: (date: IsoDate) => number,
  nights: readonly SoldNight[],
): { days: OccupancyDay[]; total: Omit<OccupancyDay, "date"> } => {
  const sold = new Map<IsoDate, { n: number; revenue: number }>();
  for (const night of nights) {
    const cur = sold.get(night.date) ?? { n: 0, revenue: 0 };
    cur.n += 1;
    cur.revenue += night.revenue;
    sold.set(night.date, cur);
  }
  const days = dates.map((date) => {
    const s = sold.get(date) ?? { n: 0, revenue: 0 };
    const avail = available(date);
    return {
      date,
      available: avail,
      sold: s.n,
      revenue: s.revenue,
      ...roomKpis({ available: avail, sold: s.n, revenue: s.revenue }),
    };
  });
  const sum = days.reduce(
    (acc, d) => ({
      available: acc.available + d.available,
      sold: acc.sold + d.sold,
      revenue: acc.revenue + d.revenue,
    }),
    { available: 0, sold: 0, revenue: 0 },
  );
  return { days, total: { ...sum, ...roomKpis(sum) } };
};

/** Room revenue by booking source over the sold nights. */
export const revenueBySource = (nights: readonly SoldNight[]) => {
  const map = new Map<string, { nights: number; revenue: number; bookings: Set<string> }>();
  for (const n of nights) {
    const cur = map.get(n.source) ?? { nights: 0, revenue: 0, bookings: new Set<string>() };
    cur.nights += 1;
    cur.revenue += n.revenue;
    cur.bookings.add(n.bookingId);
    map.set(n.source, cur);
  }
  const total = nights.reduce((a, n) => a + n.revenue, 0);
  return [...map.entries()]
    .map(([source, v]) => ({
      source,
      bookings: v.bookings.size,
      nights: v.nights,
      revenue: v.revenue,
      adrPaisa: divRound(v.revenue, v.nights),
      shareBps: divRound(v.revenue * 10_000, total),
    }))
    .sort((a, b) => b.revenue - a.revenue || a.source.localeCompare(b.source));
};

/* ---------- CSV ---------- */

const needsQuote = /[",\r\n]/;
/** Formula-looking cells are prefixed so spreadsheets never run them. */
const formulaStart = /^[=+\-@\t\r]/;

export const csvCell = (value: string | number | null | undefined): string => {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return String(value);
  let s = value;
  if (formulaStart.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return needsQuote.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/**
 * RFC 4180 CSV with a UTF-8 byte-order mark so Excel opens Bangla text
 * correctly. Lines end in CRLF.
 */
const BOM = String.fromCharCode(0xfeff);

export const toCsv = (rows: readonly (readonly (string | number | null | undefined)[])[]): string =>
  `${BOM}${rows.map((r) => r.map(csvCell).join(",")).join("\r\n")}\r\n`;

/** Paisa as a plain Taka number for spreadsheets: 123456 → "1234.56". */
export const paisaToCsv = (paisa: number): string => {
  const neg = paisa < 0;
  const abs = Math.abs(paisa);
  return `${neg ? "-" : ""}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
};

/** Basis points as a percentage number: 8550 → "85.50". */
export const bpsToCsv = (bps: number): string => (bps / 100).toFixed(2);
