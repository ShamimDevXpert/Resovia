import { addDays, todayIn } from "@resovia/core/rates";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export type Range = { from: string; to: string };

/** from/to from the query string, defaulting to the last 7 days up to today (property time). */
export const parseRange = (sp: { from?: string; to?: string }, timeZone: string): Range => {
  const today = todayIn(timeZone);
  let from = sp.from && DATE.test(sp.from) ? sp.from : null;
  let to = sp.to && DATE.test(sp.to) ? sp.to : null;
  to ??= today;
  from ??= addDays(to, -6);
  if (from > to) [from, to] = [to, from];
  return { from, to };
};

const monthStart = (d: string) => `${d.slice(0, 7)}-01`;

/** Quick ranges shown above every report. */
export const presets = (timeZone: string) => {
  const today = todayIn(timeZone);
  const thisMonth = monthStart(today);
  const lastMonthEnd = addDays(thisMonth, -1);
  return [
    { key: "today", from: today, to: today },
    { key: "yesterday", from: addDays(today, -1), to: addDays(today, -1) },
    { key: "last7", from: addDays(today, -6), to: today },
    { key: "thisMonth", from: thisMonth, to: today },
    { key: "lastMonth", from: monthStart(lastMonthEnd), to: lastMonthEnd },
  ] as const;
};

export const REPORT_TABS = {
  occupancy: "occupancy",
  revenue: "revenue",
  payments: "payments",
  cashbox: "cashbox",
  restaurant: "pos-items",
} as const;
export type ReportTab = keyof typeof REPORT_TABS;
export const isReportTab = (v: string): v is ReportTab => v in REPORT_TABS;
