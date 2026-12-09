/**
 * Profit and loss by month. Income is net of VAT and service charge (both are
 * shown as memo lines: VAT is owed to the government and service charge is
 * usually shared with staff). Expenses are what was recorded in Expenses plus
 * cash paid out in a Cashbox without an expense record, so nothing is missed.
 * Money is integer paisa.
 */

export type Label = { en: string; bn: string };

export const INCOME_SOURCES = ["rooms", "restaurant", "services", "meals", "extras"] as const;
export type IncomeSource = (typeof INCOME_SOURCES)[number];

export const INCOME_LABELS: Record<IncomeSource, Label> = {
  rooms: { en: "Rooms", bn: "রুম" },
  restaurant: { en: "Restaurant & bar", bn: "রেস্টুরেন্ট ও বার" },
  services: { en: "Other services", bn: "অন্যান্য সেবা" },
  meals: { en: "Meal plans", bn: "মিল প্ল্যান" },
  extras: { en: "Other folio charges", bn: "অন্যান্য ফোলিও চার্জ" },
};

export const UNRECORDED_CASH_LABEL: Label = {
  en: "Cash paid out without an expense record",
  bn: "খরচ হিসেবে না লেখা নগদ পরিশোধ",
};

export type PnlIncomeRow = {
  source: IncomeSource;
  month: number;
  net: number;
  serviceCharge: number;
  vat: number;
};
export type PnlExpenseRow = {
  categoryId: string | null;
  name: Label;
  month: number;
  amount: number;
};

export type PnlLine = { key: string; label: Label; months: number[]; total: number };

export type Pnl = {
  year: number;
  /** Months included: 1..12, or up to the current month for this year. */
  months: number[];
  income: PnlLine[];
  incomeTotal: PnlLine;
  expenses: PnlLine[];
  expenseTotal: PnlLine;
  net: PnlLine;
  /** Net profit as basis points of income, per month and for the year; null when income is 0. */
  marginBps: (number | null)[];
  marginTotalBps: number | null;
  serviceCharge: PnlLine;
  vat: PnlLine;
};

const zeros = () => Array.from({ length: 12 }, () => 0);
const line = (key: string, label: Label, months: number[]): PnlLine => ({
  key,
  label,
  months,
  total: months.reduce((a, b) => a + b, 0),
});
const sumLines = (key: string, label: Label, lines: readonly PnlLine[]) => {
  const m = zeros();
  for (const l of lines) l.months.forEach((v, i) => (m[i]! += v));
  return line(key, label, m);
};
const margin = (net: number, income: number) =>
  income === 0 ? null : Math.round((net * 10_000) / income);

export const buildPnl = (input: {
  year: number;
  /** Last month to show (1-12). */
  throughMonth?: number;
  income: readonly PnlIncomeRow[];
  expenses: readonly PnlExpenseRow[];
}): Pnl => {
  const through = Math.min(12, Math.max(1, input.throughMonth ?? 12));
  const months = Array.from({ length: through }, (_, i) => i + 1);
  const inMonth = (m: number) => m >= 1 && m <= through;

  const income = INCOME_SOURCES.map((source) => {
    const m = zeros();
    for (const r of input.income)
      if (r.source === source && inMonth(r.month)) m[r.month - 1]! += r.net;
    return line(source, INCOME_LABELS[source], m);
  }).filter((l) => l.months.some((v) => v !== 0) || l.key === "rooms");

  const sc = zeros();
  const vat = zeros();
  for (const r of input.income) {
    if (!inMonth(r.month)) continue;
    sc[r.month - 1]! += r.serviceCharge;
    vat[r.month - 1]! += r.vat;
  }

  const byCat = new Map<string, { label: Label; m: number[] }>();
  for (const r of input.expenses) {
    if (!inMonth(r.month)) continue;
    const key = r.categoryId ?? "unrecorded_cash";
    const entry = byCat.get(key) ?? { label: r.name, m: zeros() };
    entry.m[r.month - 1]! += r.amount;
    byCat.set(key, entry);
  }
  const expenses = [...byCat.entries()]
    .map(([key, v]) => line(key, v.label, v.m))
    .filter((l) => l.months.some((v) => v !== 0))
    .sort((a, b) =>
      a.key === "unrecorded_cash" ? 1 : b.key === "unrecorded_cash" ? -1 : b.total - a.total,
    );

  const incomeTotal = sumLines("income", { en: "Total income", bn: "মোট আয়" }, income);
  const expenseTotal = sumLines("expenses", { en: "Total expenses", bn: "মোট খরচ" }, expenses);
  const net = line(
    "net",
    { en: "Net profit", bn: "নিট লাভ" },
    incomeTotal.months.map((v, i) => v - expenseTotal.months[i]!),
  );
  const cut = (l: PnlLine): PnlLine => line(l.key, l.label, l.months.slice(0, through));
  return {
    year: input.year,
    months,
    income: income.map(cut),
    incomeTotal: cut(incomeTotal),
    expenses: expenses.map(cut),
    expenseTotal: cut(expenseTotal),
    net: cut(net),
    marginBps: months.map((m) => margin(net.months[m - 1]!, incomeTotal.months[m - 1]!)),
    marginTotalBps: margin(net.total, incomeTotal.total),
    serviceCharge: cut(
      line("service_charge", { en: "Service charge collected", bn: "আদায়কৃত সার্ভিস চার্জ" }, sc),
    ),
    vat: cut(line("vat", { en: "VAT collected", bn: "আদায়কৃত ভ্যাট" }, vat)),
  };
};

export const MONTH_LABELS: readonly Label[] = [
  { en: "Jan", bn: "জানু" },
  { en: "Feb", bn: "ফেব্রু" },
  { en: "Mar", bn: "মার্চ" },
  { en: "Apr", bn: "এপ্রিল" },
  { en: "May", bn: "মে" },
  { en: "Jun", bn: "জুন" },
  { en: "Jul", bn: "জুলাই" },
  { en: "Aug", bn: "আগস্ট" },
  { en: "Sep", bn: "সেপ্টে" },
  { en: "Oct", bn: "অক্টো" },
  { en: "Nov", bn: "নভে" },
  { en: "Dec", bn: "ডিসে" },
];

/** Rows for a CSV export (amounts in Taka with two decimals). */
export const pnlCsvRows = (p: Pnl, lang: "en" | "bn"): (string | number)[][] => {
  const tk = (paisa: number) => {
    const neg = paisa < 0;
    const abs = Math.abs(paisa);
    return `${neg ? "-" : ""}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
  };
  const head = [
    lang === "bn" ? "লাইন" : "Line",
    ...p.months.map((m) => `${MONTH_LABELS[m - 1]![lang]} ${p.year}`),
    lang === "bn" ? "মোট" : "Total",
  ];
  const row = (l: PnlLine) => [l.label[lang], ...l.months.map(tk), tk(l.total)];
  return [
    head,
    [lang === "bn" ? "আয়" : "Income"],
    ...p.income.map(row),
    row(p.incomeTotal),
    [lang === "bn" ? "খরচ" : "Expenses"],
    ...p.expenses.map(row),
    row(p.expenseTotal),
    row(p.net),
    [],
    row(p.serviceCharge),
    row(p.vat),
  ];
};
