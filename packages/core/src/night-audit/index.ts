import { formatTaka, toBanglaDigits } from "../money";
import { addDays, todayIn, type IsoDate } from "../rates/dates";

/*
 * Night audit: the pure rules. The database side (packages/db/src/night-audit)
 * loads rows, calls these, and writes the results in one transaction.
 */

export const DEFAULT_NIGHT_AUDIT_TIME = "02:00";
/** A scheduled run catches up at most this many missed days at once. */
export const MAX_CATCH_UP_DAYS = 7;
/** Synthetic actor written to posted_by / created_by by scheduled runs. */
export const NIGHT_AUDIT_ACTOR = "system:night-audit";

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
export const isAuditTime = (value: string): boolean => TIME.test(value);

/** The local wall clock of a time zone, as YYYY-MM-DD and minutes since midnight. */
export const localClock = (timeZone: string, now: Date) => {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return { date: todayIn(timeZone, now), minutes: get("hour") * 60 + get("minute") };
};

const minutesOf = (hhmm: string) => {
  const m = TIME.exec(hhmm);
  if (!m) throw new Error(`invalid audit time ${hhmm}`);
  return Number(m[1]) * 60 + Number(m[2]);
};

/**
 * The open business date. It moves only when an audit closes a day; before the
 * first audit it is the property's calendar date.
 */
export const openBusinessDate = (input: {
  businessDate: IsoDate | null;
  timeZone: string;
  now: Date;
}): IsoDate => input.businessDate ?? todayIn(input.timeZone, input.now);

/**
 * The date the next audit closes and whether it may run now. A day closes once
 * the local clock passes the audit time on the following day (02:00 closes
 * yesterday). Before the first audit the date to close is yesterday.
 */
export const auditWindow = (input: {
  businessDate: IsoDate | null;
  timeZone: string;
  auditTime: string;
  now: Date;
}): { closing: IsoDate; due: boolean; dueFrom: { date: IsoDate; time: string } } => {
  const clock = localClock(input.timeZone, input.now);
  const closing = input.businessDate ?? addDays(clock.date, -1);
  const dueDate = addDays(closing, 1);
  const due =
    clock.date > dueDate || (clock.date === dueDate && clock.minutes >= minutesOf(input.auditTime));
  return { closing, due, dueFrom: { date: dueDate, time: input.auditTime } };
};

/* ---------- room nights ---------- */

export type InHouseLine = {
  bookingRoomId: string;
  checkIn: IsoDate;
  checkOut: IsoDate;
  nightlyRates: readonly number[];
};

/** The rate of the night of `date` on a stay line, or null when the line does not cover it. */
export const nightOn = (
  line: InHouseLine,
  date: IsoDate,
): { index: number; rate: number } | null => {
  if (!(line.checkIn <= date && date < line.checkOut)) return null;
  const index = Math.round(
    (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${line.checkIn}T00:00:00Z`)) / 86_400_000,
  );
  const rate = line.nightlyRates[index];
  return rate === undefined ? null : { index, rate };
};

/**
 * Room nights the audit must post for `date`: every in-house line covering the
 * night whose folio has no effective room charge for it yet. Check-in already
 * posts the whole stay, so on a normal night this is empty; it catches nights
 * added after check-in (an extension) or charges reversed and not re-posted.
 */
export const roomNightsToPost = (
  lines: readonly InHouseLine[],
  posted: ReadonlySet<string>,
  date: IsoDate,
): { bookingRoomId: string; serviceDate: IsoDate; amount: number }[] =>
  lines.flatMap((line) => {
    const night = nightOn(line, date);
    if (!night || posted.has(postedKey(line.bookingRoomId, date))) return [];
    return [{ bookingRoomId: line.bookingRoomId, serviceDate: date, amount: night.rate }];
  });

export const postedKey = (bookingRoomId: string, serviceDate: IsoDate) =>
  `${bookingRoomId}|${serviceDate}`;

/** A confirmed booking whose arrival day has closed without a check-in is a no-show. */
export const isNoShow = (booking: { status: string; checkIn: IsoDate }, closing: IsoDate) =>
  booking.status === "confirmed" && booking.checkIn <= closing;

/* ---------- summary ---------- */

export type NightAuditSummary = {
  businessDate: IsoDate;
  nextBusinessDate: IsoDate;
  propertyName: string;
  timeZone: string;
  roomCharges: { inHouseLines: number; posted: number; amountPaisa: number };
  noShows: { count: number; codes: string[] };
  stayOverTasks: { created: number };
  openCashboxes: { name: string; businessDate: IsoDate; openedBy: string }[];
  warnings: {
    dueOutNotCheckedOut: { code: string; guest: string }[];
    unconfirmedArrivals: { code: string; guest: string }[];
  };
  day: {
    roomsAvailable: number;
    roomsSold: number;
    occupancyBps: number;
    roomRevenuePaisa: number;
    adrPaisa: number;
    revparPaisa: number;
    arrivals: number;
    departures: number;
    inHouse: number;
    payments: { method: string; amountPaisa: number }[];
    paymentsTotalPaisa: number;
    restaurant: { orders: number; salesPaisa: number };
  };
};

/* ---------- daily report email ---------- */

type Lang = "en" | "bn";

const L = {
  en: {
    subject: (name: string, date: string) => `${name}: daily report for ${date}`,
    title: "Daily report",
    rooms: "Rooms",
    occupancy: "Occupancy",
    sold: "Rooms sold",
    adr: "ADR (average daily rate)",
    revpar: "RevPAR",
    roomRevenue: "Room revenue",
    arrivals: "Arrivals",
    departures: "Departures",
    inHouse: "In house tonight",
    noShows: "No-shows",
    money: "Money",
    payments: "Payments received",
    restaurant: "Restaurant sales",
    orders: "orders",
    audit: "Night audit",
    posted: "Room nights posted by the audit",
    stayOvers: "Stay-over cleaning tasks created",
    attention: "Needs attention",
    openCashbox: (n: string, d: string, by: string) =>
      `Cashbox "${n}" from ${d} is still open (opened by ${by}). Count and close it.`,
    dueOut: (c: string, g: string) => `${c} (${g}) was due to leave but is not checked out.`,
    unconfirmed: (c: string, g: string) => `${c} (${g}) arrived on paper but was never confirmed.`,
    none: "Nothing needs attention.",
    footer: "Sent by Resovia after the night audit. Every Stay. Every Service. One Platform.",
    methods: {
      cash: "Cash",
      card: "Card",
      bkash: "bKash",
      nagad: "Nagad",
      rocket: "Rocket",
      bank: "Bank",
      other: "Other",
    } as Record<string, string>,
  },
  bn: {
    subject: (name: string, date: string) => `${name}: ${date} এর দৈনিক রিপোর্ট`,
    title: "দৈনিক রিপোর্ট",
    rooms: "রুম",
    occupancy: "অকুপেন্সি",
    sold: "বিক্রি হওয়া রুম",
    adr: "ADR (গড় দৈনিক ভাড়া)",
    revpar: "RevPAR",
    roomRevenue: "রুম আয়",
    arrivals: "আগমন",
    departures: "প্রস্থান",
    inHouse: "আজ রাতে অবস্থানরত",
    noShows: "নো-শো",
    money: "টাকা",
    payments: "প্রাপ্ত পেমেন্ট",
    restaurant: "রেস্টুরেন্ট বিক্রি",
    orders: "অর্ডার",
    audit: "নাইট অডিট",
    posted: "অডিটে পোস্ট হওয়া রুম-রাত",
    stayOvers: "স্টে-ওভার পরিষ্কারের কাজ তৈরি",
    attention: "যা দেখতে হবে",
    openCashbox: (n: string, d: string, by: string) =>
      `${d} তারিখের "${n}" ক্যাশবক্স এখনও খোলা (${by} খুলেছেন)। গুনে বন্ধ করুন।`,
    dueOut: (c: string, g: string) => `${c} (${g}) এর চেক-আউটের দিন পার হয়েছে, কিন্তু চেক-আউট হয়নি।`,
    unconfirmed: (c: string, g: string) => `${c} (${g}) বুকিং কখনও নিশ্চিত করা হয়নি।`,
    none: "দেখার মতো কিছু নেই।",
    footer: "নাইট অডিটের পর Resovia পাঠিয়েছে। Every Stay. Every Service. One Platform.",
    methods: {
      cash: "নগদ",
      card: "কার্ড",
      bkash: "বিকাশ",
      nagad: "নগদ (Nagad)",
      rocket: "রকেট",
      bank: "ব্যাংক",
      other: "অন্যান্য",
    } as Record<string, string>,
  },
} as const;

export const formatBps = (bps: number, lang: Lang = "en") => {
  const s = `${(bps / 100).toFixed(1)}%`;
  return lang === "bn" ? toBanglaDigits(s) : s;
};

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The one-page daily report the owner receives after each audit. */
export const renderDailyReport = (
  s: NightAuditSummary,
  lang: Lang = "en",
): { subject: string; text: string; html: string } => {
  const t = L[lang];
  const bn = lang === "bn";
  const money = (p: number) => formatTaka(p, { bangla: bn });
  const num = (n: number) => (bn ? toBanglaDigits(String(n)) : String(n));
  const date = bn ? toBanglaDigits(s.businessDate) : s.businessDate;
  const d = s.day;

  const sections: { title: string; rows: [string, string][] }[] = [
    {
      title: t.rooms,
      rows: [
        [
          t.occupancy,
          `${formatBps(d.occupancyBps, lang)} (${num(d.roomsSold)}/${num(d.roomsAvailable)})`,
        ],
        [t.roomRevenue, money(d.roomRevenuePaisa)],
        [t.adr, money(d.adrPaisa)],
        [t.revpar, money(d.revparPaisa)],
        [t.arrivals, num(d.arrivals)],
        [t.departures, num(d.departures)],
        [t.inHouse, num(d.inHouse)],
        [t.noShows, num(s.noShows.count)],
      ],
    },
    {
      title: t.money,
      rows: [
        ...d.payments.map((p): [string, string] => [
          `${t.payments}: ${t.methods[p.method] ?? p.method}`,
          money(p.amountPaisa),
        ]),
        [t.payments, money(d.paymentsTotalPaisa)],
        [
          t.restaurant,
          `${money(d.restaurant.salesPaisa)} (${num(d.restaurant.orders)} ${t.orders})`,
        ],
      ],
    },
    {
      title: t.audit,
      rows: [
        [t.posted, num(s.roomCharges.posted)],
        [t.stayOvers, num(s.stayOverTasks.created)],
      ],
    },
  ];
  const attention = [
    ...s.openCashboxes.map((c) =>
      t.openCashbox(c.name, bn ? toBanglaDigits(c.businessDate) : c.businessDate, c.openedBy),
    ),
    ...s.warnings.dueOutNotCheckedOut.map((w) => t.dueOut(w.code, w.guest)),
    ...s.warnings.unconfirmedArrivals.map((w) => t.unconfirmed(w.code, w.guest)),
  ];

  const subject = t.subject(s.propertyName, date);
  const text = [
    `${t.title}: ${s.propertyName}, ${date}`,
    "",
    ...sections.flatMap((sec) => [sec.title, ...sec.rows.map(([k, v]) => `  ${k}: ${v}`), ""]),
    t.attention,
    ...(attention.length ? attention.map((a) => `  - ${a}`) : [`  ${t.none}`]),
    "",
    t.footer,
  ].join("\n");

  const row = ([k, v]: [string, string]) =>
    `<tr><td style="padding:4px 0;color:#475569">${escapeHtml(k)}</td><td style="padding:4px 0;text-align:right;font-variant-numeric:tabular-nums">${escapeHtml(v)}</td></tr>`;
  const html = `<!doctype html><html lang="${lang}"><body style="margin:0;background:#f1f5f9;font-family:Inter,'Hind Siliguri',Arial,sans-serif;color:#0f172a">
<div style="max-width:560px;margin:24px auto;background:#fff;border:1px solid #e2e8f0;border-radius:14px;padding:24px">
<p style="margin:0;color:#0f766e;font-weight:600">${escapeHtml(t.title)}</p>
<h1 style="margin:4px 0 16px;font-size:20px">${escapeHtml(s.propertyName)} · ${escapeHtml(date)}</h1>
${sections
  .map(
    (sec) =>
      `<h2 style="font-size:14px;margin:16px 0 4px">${escapeHtml(sec.title)}</h2><table style="width:100%;font-size:14px;border-collapse:collapse">${sec.rows.map(row).join("")}</table>`,
  )
  .join("\n")}
<h2 style="font-size:14px;margin:16px 0 4px">${escapeHtml(t.attention)}</h2>
${
  attention.length
    ? `<ul style="margin:0;padding-left:18px;font-size:14px;color:#b45309">${attention.map((a) => `<li>${escapeHtml(a)}</li>`).join("")}</ul>`
    : `<p style="margin:0;font-size:14px;color:#475569">${escapeHtml(t.none)}</p>`
}
<p style="margin:24px 0 0;font-size:12px;color:#94a3b8">${escapeHtml(t.footer)}</p>
</div></body></html>`;
  return { subject, text, html };
};
