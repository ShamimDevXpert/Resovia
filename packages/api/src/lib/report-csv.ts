import { bpsToCsv, paisaToCsv, toCsv, type ReportKind } from "@resovia/core/reports";
import type {
  CashboxReport,
  OccupancyReport,
  PaymentsReport,
  PosItemsReport,
  RevenueReport,
} from "@resovia/db";

type Lang = "en" | "bn";

const H: Record<Lang, Record<string, string>> = {
  en: {
    date: "Date",
    available: "Rooms available",
    sold: "Rooms sold",
    occupancy: "Occupancy %",
    revenue: "Room revenue (Tk)",
    adr: "ADR (Tk)",
    revpar: "RevPAR (Tk)",
    total: "Total",
    source: "Source",
    bookings: "Bookings",
    nights: "Room nights",
    share: "Share %",
    method: "Method",
    count: "Payments",
    received: "Received (Tk)",
    refunded: "Refunded (Tk)",
    frontDesk: "Front desk net (Tk)",
    restaurant: "Restaurant (Tk)",
    net: "Net (Tk)",
    cashbox: "Cashbox",
    status: "Status",
    opening: "Opening float (Tk)",
    cashIn: "Cash in (Tk)",
    cashOut: "Cash out (Tk)",
    expected: "Expected (Tk)",
    counted: "Counted (Tk)",
    variance: "Variance (Tk)",
    openedBy: "Opened by",
    closedBy: "Closed by",
    approvedBy: "Approved by",
    item: "Item",
    outlet: "Outlet",
    category: "Category",
    quantity: "Quantity",
    orders: "Orders",
    sales: "Sales (Tk)",
  },
  bn: {
    date: "তারিখ",
    available: "খালি রুম",
    sold: "বিক্রি রুম",
    occupancy: "অকুপেন্সি %",
    revenue: "রুম আয় (টাকা)",
    adr: "ADR (টাকা)",
    revpar: "RevPAR (টাকা)",
    total: "মোট",
    source: "উৎস",
    bookings: "বুকিং",
    nights: "রুম-রাত",
    share: "অংশ %",
    method: "মাধ্যম",
    count: "পেমেন্ট",
    received: "প্রাপ্ত (টাকা)",
    refunded: "ফেরত (টাকা)",
    frontDesk: "ফ্রন্ট ডেস্ক নিট (টাকা)",
    restaurant: "রেস্টুরেন্ট (টাকা)",
    net: "নিট (টাকা)",
    cashbox: "ক্যাশবক্স",
    status: "অবস্থা",
    opening: "শুরুর টাকা (টাকা)",
    cashIn: "জমা (টাকা)",
    cashOut: "খরচ (টাকা)",
    expected: "প্রত্যাশিত (টাকা)",
    counted: "গোনা (টাকা)",
    variance: "পার্থক্য (টাকা)",
    openedBy: "খুলেছেন",
    closedBy: "বন্ধ করেছেন",
    approvedBy: "অনুমোদন",
    item: "আইটেম",
    outlet: "আউটলেট",
    category: "ক্যাটাগরি",
    quantity: "পরিমাণ",
    orders: "অর্ডার",
    sales: "বিক্রি (টাকা)",
  },
};

export type ReportData =
  | { kind: "occupancy"; data: OccupancyReport }
  | { kind: "revenue"; data: RevenueReport }
  | { kind: "payments"; data: PaymentsReport }
  | { kind: "cashbox"; data: CashboxReport }
  | { kind: "pos-items"; data: PosItemsReport };

/** A report as CSV: amounts in Taka with two decimals, percentages as numbers. */
export function reportToCsv(report: ReportData, lang: Lang): string {
  const h = H[lang];
  const tk = paisaToCsv;
  switch (report.kind) {
    case "occupancy": {
      const r = report.data;
      return toCsv([
        [h.date, h.available, h.sold, h.occupancy, h.revenue, h.adr, h.revpar],
        ...r.days.map((d) => [
          d.date,
          d.available,
          d.sold,
          bpsToCsv(d.occupancyBps),
          tk(d.revenue),
          tk(d.adrPaisa),
          tk(d.revparPaisa),
        ]),
        [
          h.total,
          r.total.available,
          r.total.sold,
          bpsToCsv(r.total.occupancyBps),
          tk(r.total.revenue),
          tk(r.total.adrPaisa),
          tk(r.total.revparPaisa),
        ],
      ]);
    }
    case "revenue": {
      const r = report.data;
      return toCsv([
        [h.source, h.bookings, h.nights, h.revenue, h.adr, h.share],
        ...r.bySource.map((s) => [
          s.source,
          s.bookings,
          s.nights,
          tk(s.revenue),
          tk(s.adrPaisa),
          bpsToCsv(s.shareBps),
        ]),
        [
          h.total,
          null,
          r.bySource.reduce((a, s) => a + s.nights, 0),
          tk(r.roomRevenue),
          null,
          null,
        ],
      ]);
    }
    case "payments": {
      const r = report.data;
      return toCsv([
        [h.method, h.count, h.received, h.refunded, h.frontDesk, h.restaurant, h.net],
        ...r.methods.map((m) => [
          m.method,
          m.count,
          tk(m.received),
          tk(m.refunded),
          tk(m.frontDesk),
          tk(m.restaurant),
          tk(m.net),
        ]),
        [h.total, null, null, null, null, null, tk(r.total)],
      ]);
    }
    case "cashbox": {
      const r = report.data;
      return toCsv([
        [
          h.date,
          h.cashbox,
          h.status,
          h.opening,
          h.cashIn,
          h.cashOut,
          h.expected,
          h.counted,
          h.variance,
          h.openedBy,
          h.closedBy,
          h.approvedBy,
        ],
        ...r.sessions.map((s) => [
          s.businessDate,
          s.cashbox,
          s.status,
          tk(s.openingFloat),
          tk(s.cashIn),
          tk(s.cashOut),
          tk(s.expected),
          s.counted === null ? null : tk(s.counted),
          s.variance === null ? null : tk(s.variance),
          s.openedBy,
          s.closedBy,
          s.approvedBy,
        ]),
      ]);
    }
    case "pos-items": {
      const r = report.data;
      return toCsv([
        [h.item, h.outlet, h.category, h.quantity, h.orders, h.sales],
        ...r.items.map((i) => [
          lang === "bn" && i.nameBn ? i.nameBn : i.name,
          i.outlet,
          i.category,
          i.quantity,
          i.orders,
          tk(i.sales),
        ]),
        [h.total, null, null, r.totals.quantity, null, tk(r.totals.sales)],
      ]);
    }
  }
}

export const csvFileName = (kind: ReportKind, from: string, to: string) =>
  `resovia-${kind}-${from}-to-${to}.csv`;
