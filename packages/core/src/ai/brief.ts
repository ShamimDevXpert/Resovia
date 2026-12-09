import { formatQty } from "../inventory";
import { formatTaka, toBanglaDigits } from "../money";

/**
 * The daily brief: six cards built from numbers the database already has.
 * No model is involved, so the brief works without an API key and its
 * numbers always match the dashboard. A card is left out when the member may
 * not see that area (null section).
 */

export type BriefNumbers = {
  propertyName: string;
  businessDate: string;
  arrivals: { expected: number; done: number; notReady: number } | null;
  departures: { expected: number; done: number } | null;
  rooms: { dirty: number; outOfOrder: number; total: number; occupied: number } | null;
  lowStock: {
    count: number;
    items: { name: string; onHandMilli: number; reorderMilli: number | null; unit: string }[];
  } | null;
  attendance: {
    scheduled: number;
    present: number;
    late: number;
    absent: number;
    onLeave: number;
  } | null;
  money: {
    paymentsPaisa: number;
    cashInPaisa: number;
    cashOutPaisa: number;
    expectedCashPaisa: number;
    openDrawers: number;
    expensesPaisa: number;
  } | null;
};

export const BRIEF_CARDS = [
  "arrivals",
  "departures",
  "rooms",
  "low_stock",
  "attendance",
  "money",
] as const;
export type BriefCardId = (typeof BRIEF_CARDS)[number];

export type BriefTone = "success" | "warning" | "danger" | "info" | "neutral";

export type BriefCard = {
  id: BriefCardId;
  tone: BriefTone;
  title: string;
  value: string;
  lines: string[];
  href: string;
};

type Loc = "en" | "bn";

const num = (n: number, loc: Loc) => (loc === "bn" ? toBanglaDigits(String(n)) : String(n));
const tk = (p: number, loc: Loc) => formatTaka(p, { bangla: loc === "bn" });
const T = <A extends unknown[]>(en: (...a: A) => string, bn: (...a: A) => string) => ({ en, bn });

const S = {
  arrivals: T(
    () => "Arrivals",
    () => "আগমন",
  ),
  arrivalsLeft: T(
    (left: string) => `${left} still to check in`,
    (left: string) => `${left} জন চেক-ইন বাকি`,
  ),
  notReady: T(
    (n: string) => `${n} arriving room not ready`,
    (n: string) => `${n}টি আগত রুম প্রস্তুত নয়`,
  ),
  departures: T(
    () => "Departures",
    () => "প্রস্থান",
  ),
  depLeft: T(
    (left: string) => `${left} still to check out`,
    (left: string) => `${left} জন চেক-আউট বাকি`,
  ),
  rooms: T(
    () => "Dirty rooms",
    () => "অপরিষ্কার রুম",
  ),
  roomsLine: T(
    (occ: string, total: string) => `${occ} of ${total} rooms occupied`,
    (occ: string, total: string) => `${total}টির মধ্যে ${occ}টি রুমে অতিথি`,
  ),
  ooo: T(
    (n: string) => `${n} out of order`,
    (n: string) => `${n}টি বন্ধ`,
  ),
  lowStock: T(
    () => "Low stock",
    () => "কম স্টক",
  ),
  allStocked: T(
    () => "Everything is above its reorder level",
    () => "সব আইটেম রি-অর্ডার লেভেলের উপরে",
  ),
  attendance: T(
    () => "Attendance",
    () => "হাজিরা",
  ),
  attLine: T(
    (late: string, absent: string, leave: string) =>
      `${late} late · ${absent} absent · ${leave} on leave`,
    (late: string, absent: string, leave: string) =>
      `${late} দেরিতে · ${absent} অনুপস্থিত · ${leave} ছুটিতে`,
  ),
  money: T(
    () => "Today's money",
    () => "আজকের টাকা",
  ),
  moneyLine: T(
    (i: string, o: string) => `Cash in ${i} · cash out ${o}`,
    (i: string, o: string) => `নগদ জমা ${i} · নগদ খরচ ${o}`,
  ),
  expected: T(
    (e: string, d: string) => `Expected in drawers ${e} (${d} open)`,
    (e: string, d: string) => `ড্রয়ারে থাকার কথা ${e} (${d}টি খোলা)`,
  ),
  expenses: T(
    (e: string) => `Expenses ${e}`,
    (e: string) => `খরচ ${e}`,
  ),
};

export const composeBrief = (n: BriefNumbers, loc: Loc): BriefCard[] => {
  const cards: BriefCard[] = [];
  if (n.arrivals) {
    const left = n.arrivals.expected - n.arrivals.done;
    const lines = [S.arrivalsLeft[loc](num(left, loc))];
    if (n.arrivals.notReady > 0) lines.push(S.notReady[loc](num(n.arrivals.notReady, loc)));
    cards.push({
      id: "arrivals",
      tone: n.arrivals.notReady > 0 ? "warning" : left > 0 ? "info" : "success",
      title: S.arrivals[loc](),
      value: `${num(n.arrivals.done, loc)}/${num(n.arrivals.expected, loc)}`,
      lines,
      href: "/bookings/board",
    });
  }
  if (n.departures) {
    const left = n.departures.expected - n.departures.done;
    cards.push({
      id: "departures",
      tone: left > 0 ? "info" : "success",
      title: S.departures[loc](),
      value: `${num(n.departures.done, loc)}/${num(n.departures.expected, loc)}`,
      lines: [S.depLeft[loc](num(left, loc))],
      href: "/bookings/table",
    });
  }
  if (n.rooms) {
    const lines = [S.roomsLine[loc](num(n.rooms.occupied, loc), num(n.rooms.total, loc))];
    if (n.rooms.outOfOrder > 0) lines.push(S.ooo[loc](num(n.rooms.outOfOrder, loc)));
    cards.push({
      id: "rooms",
      tone: n.rooms.dirty > 0 ? "warning" : "success",
      title: S.rooms[loc](),
      value: num(n.rooms.dirty, loc),
      lines,
      href: "/housekeeping/tasks",
    });
  }
  if (n.lowStock) {
    const lines = n.lowStock.items
      .slice(0, 4)
      .map((i) => `${i.name}: ${formatQty(i.onHandMilli)} ${i.unit}`);
    cards.push({
      id: "low_stock",
      tone: n.lowStock.count > 0 ? "warning" : "success",
      title: S.lowStock[loc](),
      value: num(n.lowStock.count, loc),
      lines: lines.length ? lines : [S.allStocked[loc]()],
      href: "/inventory/items?show=low",
    });
  }
  if (n.attendance) {
    const a = n.attendance;
    cards.push({
      id: "attendance",
      tone: a.absent > 0 ? "warning" : "success",
      title: S.attendance[loc](),
      value: `${num(a.present, loc)}/${num(a.scheduled, loc)}`,
      lines: [S.attLine[loc](num(a.late, loc), num(a.absent, loc), num(a.onLeave, loc))],
      href: "/staff/attendance",
    });
  }
  if (n.money) {
    const m = n.money;
    cards.push({
      id: "money",
      tone: "neutral",
      title: S.money[loc](),
      value: tk(m.paymentsPaisa, loc),
      lines: [
        S.moneyLine[loc](tk(m.cashInPaisa, loc), tk(m.cashOutPaisa, loc)),
        S.expected[loc](tk(m.expectedCashPaisa, loc), num(m.openDrawers, loc)),
        S.expenses[loc](tk(m.expensesPaisa, loc)),
      ],
      href: "/cashbox/today",
    });
  }
  return cards;
};

/** Plain text of the brief, for the chat tool and the stored copy. */
export const briefText = (n: BriefNumbers, loc: Loc): string =>
  [
    `${n.propertyName} · ${loc === "bn" ? toBanglaDigits(n.businessDate) : n.businessDate}`,
    ...composeBrief(n, loc).map((c) => `${c.title}: ${c.value}. ${c.lines.join("; ")}`),
  ].join("\n");

/** Drop the sections a member may not see before the brief leaves the server. */
export const briefFor = (
  n: BriefNumbers,
  can: { bookings: boolean; rooms: boolean; inventory: boolean; staff: boolean; cash: boolean },
): BriefNumbers => ({
  ...n,
  arrivals: can.bookings ? n.arrivals : null,
  departures: can.bookings ? n.departures : null,
  rooms: can.rooms ? n.rooms : null,
  lowStock: can.inventory ? n.lowStock : null,
  attendance: can.staff ? n.attendance : null,
  money: can.cash ? n.money : null,
});
