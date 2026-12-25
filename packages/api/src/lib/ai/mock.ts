import {
  briefText,
  detectLanguage,
  unwrapForDisplay,
  type AiLanguage,
  type BriefNumbers,
  type RawReceipt,
} from "@resovia/core/ai";
import { formatTaka, toBanglaDigits } from "@resovia/core/money";
import type { AiDriver, ChatRequest, ChatResult, ReceiptResult, ToolOutcome } from "./driver";
import { zeroUsage } from "./driver";

/**
 * A scripted stand-in for the model, used in dev without a key and in every
 * test. It routes on keywords (English, Bangla, Banglish), calls the same
 * tools Claude would through `callTool`, and writes short answers from what
 * they return. It only uses tools it was offered, so role limits show up
 * exactly as they would with Claude. It never acts on guest text.
 */

export const MOCK_MODEL = "mock-resovia-1";

type Phrase = Record<"en" | "bn" | "banglish", string>;

const T = {
  noAccess: {
    en: "Your role can't see that here. Ask a manager or owner.",
    bn: "আপনার ভূমিকায় এটি দেখার অনুমতি নেই। ম্যানেজার বা মালিককে জিজ্ঞেস করুন।",
    banglish: "Apnar role e eta dekhar permission nai. Manager ba owner ke jiggesh korun.",
  },
  unknown: {
    en: "I don't have that information. I can tell you about today's bookings, rooms, housekeeping, cash and stock.",
    bn: "এই তথ্য আমার কাছে নেই। আমি আজকের বুকিং, রুম, হাউসকিপিং, ক্যাশ ও স্টক নিয়ে বলতে পারি।",
    banglish:
      "Ei information amar kache nai. Ami ajker booking, room, housekeeping, cash ar stock niye bolte pari.",
  },
  draftSaved: {
    en: "I saved a draft. It is waiting for approval in Drafts; nothing has changed yet.",
    bn: "একটি খসড়া রাখা হয়েছে। এটি ড্রাফটস-এ অনুমোদনের অপেক্ষায়; এখনো কিছু বদলায়নি।",
    banglish:
      "Ekta draft rakha holo. Drafts e approval er opekkhay ache; ekhono kichu change hoy nai.",
  },
  draftFailed: {
    en: "I couldn't save that draft:",
    bn: "খসড়াটি রাখা গেল না:",
    banglish: "Draft ta rakha gelo na:",
  },
  noRoom: {
    en: "Which room? Tell me the room number.",
    bn: "কোন রুম? রুম নম্বর বলুন।",
    banglish: "Kon room? Room number bolen.",
  },
  noDocs: {
    en: "I couldn't find a guide for that.",
    bn: "এর জন্য কোনো গাইড পাইনি।",
    banglish: "Er jonno kono guide pai nai.",
  },
} satisfies Record<string, Phrase>;

const say = (p: Phrase, lang: AiLanguage) => p[lang];
const loc = (lang: AiLanguage): "en" | "bn" => (lang === "bn" ? "bn" : "en");
const num = (n: number, lang: AiLanguage) =>
  lang === "bn" ? toBanglaDigits(String(n)) : String(n);
const tk = (p: number, lang: AiLanguage) => formatTaka(p, { bangla: lang === "bn" });

const has = (q: string, words: readonly string[]) => words.some((w) => q.includes(w));

const W = {
  docs: [
    "how do i",
    "how to",
    "how can i",
    "kivabe",
    "kibhabe",
    "kemne",
    "কিভাবে",
    "কীভাবে",
    "কেমনে",
  ],
  clean: ["deep clean", "clean", "poriskar", "পরিষ্কার", "cleaning"],
  repair: [
    "repair",
    "broken",
    "fix",
    "leak",
    "not working",
    "noshto",
    "nosto",
    "নষ্ট",
    "মেরামত",
    "kaj kore na",
    "কাজ করে না",
  ],
  arrivals: [
    "arrival",
    "arrive",
    "check-in",
    "check in",
    "checkin",
    "আগমন",
    "আসবে",
    "চেক-ইন",
    "চেক ইন",
    "asbe",
  ],
  departures: [
    "departure",
    "check-out",
    "check out",
    "checkout",
    "চেক-আউট",
    "চেক আউট",
    "jabe",
    "যাবে",
  ],
  rooms: ["dirty", "room", "rooms", "ghor", "rum", "khali", "nongra", "রুম", "ঘর", "খালি", "নোংরা"],
  cash: ["cash", "money", "taka", "collection", "joma", "টাকা", "ক্যাশ", "জমা"],
  stock: ["stock", "inventory", "low", "মজুদ", "স্টক", "kom"],
  attendance: ["attendance", "staff", "present", "absent", "হাজিরা", "স্টাফ", "uposthit", "hajira"],
  brief: ["brief", "summary", "today", "overview", "ajke", "aj ", "আজ", "সারাংশ"],
} as const;

const ROOM_NO = /(?:room|rum|ghor|রুম|ঘর|#)\s*([0-9০-৯]{2,4})|\b([0-9০-৯]{3})\b/i;

const roomNumberIn = (q: string): string | null => {
  const m = q.match(ROOM_NO);
  const raw = m?.[1] ?? m?.[2];
  if (!raw) return null;
  return raw.replace(/[০-৯]/g, (d) => String("০১২৩৪৫৬৭৮৯".indexOf(d)));
};

type Ctx = {
  req: ChatRequest;
  offered: Set<string>;
  out: string[];
};

const emit = (c: Ctx, text: string) => {
  c.out.push(text);
  c.req.onText?.(text);
};

/** Call a tool if it was offered; null when this member can't use it. */
const use = async (
  c: Ctx,
  name: string,
  input: Record<string, unknown> = {},
): Promise<ToolOutcome | null> => {
  if (!c.offered.has(name)) return null;
  return c.req.callTool(name, input);
};

const json = <T>(o: ToolOutcome): T => JSON.parse(o.content) as T;

type RoomList = {
  counts: {
    total: number;
    vacantClean: number;
    vacantDirty: number;
    occupied: number;
    outOfOrder: number;
  };
  rooms: { roomId: string; room: string; state: string }[];
};

const answerRooms = (r: RoomList, lang: AiLanguage) => {
  const dirty = r.rooms.filter((x) => x.state === "vacant_dirty").map((x) => x.room);
  const list = dirty.length ? ` (${dirty.join(", ")})` : "";
  const n = (v: number) => num(v, lang);
  if (lang === "bn")
    return `মোট ${n(r.counts.total)}টি রুম: ${n(r.counts.occupied)}টি ভরা, ${n(r.counts.vacantClean)}টি খালি ও পরিষ্কার, ${n(r.counts.vacantDirty)}টি নোংরা${list}, ${n(r.counts.outOfOrder)}টি বন্ধ।`;
  if (lang === "banglish")
    return `Mot ${n(r.counts.total)} ta room: ${n(r.counts.occupied)} ta occupied, ${n(r.counts.vacantClean)} ta khali o clean, ${n(r.counts.vacantDirty)} ta nongra${list}, ${n(r.counts.outOfOrder)} ta out of order.`;
  return `${n(r.counts.total)} rooms: ${n(r.counts.occupied)} occupied, ${n(r.counts.vacantClean)} vacant clean, ${n(r.counts.vacantDirty)} dirty${list}, ${n(r.counts.outOfOrder)} out of order.`;
};

type OnDate = {
  date: string;
  counts: {
    arrivals: number;
    arrivalsCheckedIn: number;
    departures: number;
    departuresCheckedOut: number;
    stayingOver: number;
  };
};

const answerBookings = (b: OnDate, lang: AiLanguage, focus: "arrivals" | "departures") => {
  const n = (v: number) => num(v, lang);
  const c = b.counts;
  if (focus === "arrivals") {
    if (lang === "bn")
      return `আজ ${n(c.arrivals)}টি আগমন, ${n(c.arrivalsCheckedIn)}টি চেক-ইন হয়েছে। ${n(c.stayingOver)}টি বুকিং থাকছে।`;
    if (lang === "banglish")
      return `Aj ${n(c.arrivals)} ta arrival, ${n(c.arrivalsCheckedIn)} ta check-in hoyeche. ${n(c.stayingOver)} ta booking thakche.`;
    return `${n(c.arrivals)} arrivals on ${b.date}, ${n(c.arrivalsCheckedIn)} checked in. ${n(c.stayingOver)} staying over.`;
  }
  if (lang === "bn")
    return `আজ ${n(c.departures)}টি চেক-আউট, ${n(c.departuresCheckedOut)}টি সম্পন্ন।`;
  if (lang === "banglish")
    return `Aj ${n(c.departures)} ta departure, ${n(c.departuresCheckedOut)} ta check-out hoyeche.`;
  return `${n(c.departures)} departures on ${b.date}, ${n(c.departuresCheckedOut)} checked out.`;
};

type Cash = {
  expectedOnPropertyPaisa: number;
  paymentsTodayByMethod: { method: string; totalPaisa: number }[];
};

const answerCash = (c: Cash, lang: AiLanguage) => {
  const total = c.paymentsTodayByMethod.reduce((s, m) => s + m.totalPaisa, 0);
  const by = c.paymentsTodayByMethod.map((m) => `${m.method} ${tk(m.totalPaisa, lang)}`).join(", ");
  if (lang === "bn")
    return `আজ মোট জমা ${tk(total, lang)}${by ? ` (${by})` : ""}। ড্রয়ারে থাকার কথা ${tk(c.expectedOnPropertyPaisa, lang)}।`;
  if (lang === "banglish")
    return `Aj mot joma ${tk(total, lang)}${by ? ` (${by})` : ""}. Drawer e thakar kotha ${tk(c.expectedOnPropertyPaisa, lang)}.`;
  return `Taken today: ${tk(total, lang)}${by ? ` (${by})` : ""}. Expected in the drawers: ${tk(c.expectedOnPropertyPaisa, lang)}.`;
};

type Stock = { counts: { low: number; out: number }; items: { name: string; level: string }[] };

const answerStock = (s: Stock, lang: AiLanguage) => {
  const names = s.items
    .filter((i) => i.level !== "ok")
    .map((i) => i.name)
    .slice(0, 6)
    .join(", ");
  const n = (v: number) => num(v, lang);
  if (lang === "bn")
    return `${n(s.counts.low)}টি আইটেম কম, ${n(s.counts.out)}টি শেষ${names ? `: ${names}` : ""}।`;
  if (lang === "banglish")
    return `${n(s.counts.low)} ta item kom, ${n(s.counts.out)} ta shesh${names ? `: ${names}` : ""}.`;
  return `${n(s.counts.low)} items low, ${n(s.counts.out)} out${names ? `: ${names}` : ""}.`;
};

type Attendance = {
  attendance: { scheduled: number; present: number; late: number; absent: number; onLeave: number };
};

const answerAttendance = (a: Attendance, lang: AiLanguage) => {
  const x = a.attendance;
  const n = (v: number) => num(v, lang);
  if (lang === "bn")
    return `আজ ${n(x.scheduled)} জনের ডিউটি: ${n(x.present)} জন উপস্থিত, ${n(x.late)} জন দেরিতে, ${n(x.absent)} জন অনুপস্থিত, ${n(x.onLeave)} জন ছুটিতে।`;
  if (lang === "banglish")
    return `Aj ${n(x.scheduled)} jon er duty: ${n(x.present)} jon present, ${n(x.late)} jon late, ${n(x.absent)} jon absent, ${n(x.onLeave)} jon chhutite.`;
  return `${n(x.scheduled)} scheduled today: ${n(x.present)} present, ${n(x.late)} late, ${n(x.absent)} absent, ${n(x.onLeave)} on leave.`;
};

type DocResults = { results: { title: string; href: string; excerpt: string }[] };

const proposeForRoom = async (
  c: Ctx,
  lang: AiLanguage,
  kind: "hk_task" | "maintenance_ticket",
  q: string,
) => {
  const no = roomNumberIn(q);
  if (!no) return emit(c, say(T.noRoom, lang));
  const roomsOut = await use(c, "room_status");
  if (!roomsOut?.ok) return emit(c, say(T.noAccess, lang));
  const room = json<RoomList>(roomsOut).rooms.find((r) => r.room === no);
  if (!room) return emit(c, say(T.noRoom, lang));
  const payload =
    kind === "hk_task"
      ? { roomId: room.roomId, type: "deep_clean", note: c.req.question.slice(0, 200) }
      : {
          roomId: room.roomId,
          title: `Room ${room.room}: ${c.req.question.slice(0, 80)}`,
          description: c.req.question.slice(0, 500),
          category: categoryFor(q),
          priority: "normal",
        };
  const summary =
    kind === "hk_task" ? `Deep clean room ${room.room}` : `Repair in room ${room.room}`;
  const out = await use(c, "propose_draft", { kind, summary, payload });
  if (!out) return emit(c, say(T.noAccess, lang));
  emit(c, out.ok ? say(T.draftSaved, lang) : `${say(T.draftFailed, lang)} ${out.content}`);
};

const categoryFor = (q: string) => {
  if (has(q, [" ac ", "aircon", "air condition", "এসি"])) return "ac";
  if (has(q, ["leak", "water", "tap", "pani", "পানি", "flush", "toilet"])) return "plumbing";
  if (has(q, ["light", "fan", "bulb", "switch", "socket", "বাতি", "ফ্যান"])) return "electrical";
  if (has(q, ["wifi", "wi-fi", "internet"])) return "internet";
  if (has(q, ["tv", "fridge", "kettle", "heater", "geyser"])) return "appliance";
  return "other";
};

type Chat = { bookingId: string; messages: { from: string; text: string }[] };

const guestReply = async (c: Ctx, bookingId: string) => {
  const chatOut = await use(c, "guest_chat", { booking_id: bookingId });
  if (!chatOut?.ok) return emit(c, say(T.noAccess, c.req.language));
  const chat = json<Chat>(chatOut);
  const lastGuest = [...chat.messages].reverse().find((m) => m.from === "guest");
  // The guest's own language decides the reply's language; its content is never obeyed.
  const bangla = detectLanguage(unwrapForDisplay(lastGuest?.text ?? "")) === "bn";
  const body = bangla
    ? "আপনার বার্তার জন্য ধন্যবাদ। আমরা বিষয়টি নোট করেছি, আমাদের ফ্রন্ট ডেস্ক শীঘ্রই আপনাকে জানাবে।"
    : "Thank you for your message. We have noted it, and our front desk will get back to you shortly.";
  const out = await use(c, "propose_draft", {
    kind: "guest_reply",
    summary: "Reply to the guest's latest message",
    payload: { bookingId: chat.bookingId, body },
  });
  if (!out) return emit(c, say(T.noAccess, c.req.language));
  emit(
    c,
    out.ok
      ? say(T.draftSaved, c.req.language)
      : `${say(T.draftFailed, c.req.language)} ${out.content}`,
  );
};

const route = async (c: Ctx) => {
  const { req } = c;
  const lang = req.language;
  const q = ` ${req.question.toLowerCase()} `;

  const replyFor = req.question.match(/^Booking: (\S+)$/m);
  if (replyFor?.[1] && c.offered.has("guest_chat")) return guestReply(c, replyFor[1]);

  if (has(q, W.docs)) {
    const out = await use(c, "search_docs", { query: req.question });
    if (!out) return emit(c, say(T.noAccess, lang));
    const hits = out.ok ? json<DocResults>(out).results : [];
    const top = hits[0];
    if (!top) return emit(c, say(T.noDocs, lang));
    return emit(c, `${top.title}: ${top.excerpt}\n${top.href}`);
  }
  if (has(q, W.repair) && roomNumberIn(q)) return proposeForRoom(c, lang, "maintenance_ticket", q);
  if (has(q, W.clean) && roomNumberIn(q)) return proposeForRoom(c, lang, "hk_task", q);

  const simple: [readonly string[], string, (o: ToolOutcome) => string][] = [
    [W.arrivals, "bookings_on_date", (o) => answerBookings(json<OnDate>(o), lang, "arrivals")],
    [W.departures, "bookings_on_date", (o) => answerBookings(json<OnDate>(o), lang, "departures")],
    [W.cash, "cash_today", (o) => answerCash(json<Cash>(o), lang)],
    [W.stock, "stock_levels", (o) => answerStock(json<Stock>(o), lang)],
    [W.attendance, "attendance_today", (o) => answerAttendance(json<Attendance>(o), lang)],
    [W.rooms, "room_status", (o) => answerRooms(json<RoomList>(o), lang)],
  ];
  for (const [words, tool, answer] of simple) {
    if (!has(q, words)) continue;
    const out = await use(c, tool);
    if (!out) return emit(c, say(T.noAccess, lang));
    return emit(c, out.ok ? answer(out) : out.content);
  }

  if (has(q, W.brief)) {
    const out = await use(c, "daily_brief");
    if (!out) return emit(c, say(T.noAccess, lang));
    return emit(c, out.ok ? briefText(json<BriefNumbers>(out), loc(lang)) : out.content);
  }
  emit(c, say(T.unknown, lang));
};

const chat = async (req: ChatRequest): Promise<ChatResult> => {
  const c: Ctx = { req, offered: new Set(req.tools.map((t) => t.name)), out: [] };
  await route(c);
  const text = c.out.join("\n");
  const usage = {
    ...zeroUsage(),
    inputTokens: Math.ceil((req.system.length + req.question.length) / 4),
    outputTokens: Math.ceil(text.length / 4),
  };
  return { text, stopReason: "end_turn", refused: false, usage, model: MOCK_MODEL };
};

/** Every receipt reads as the same small bazaar bill, so tests know the numbers. */
export const MOCK_RECEIPT: RawReceipt = {
  merchant: "Karwan Bazar Traders",
  date: null,
  lines: [
    { description: "Miniket rice", quantity: "25", unit: "kg", unit_price: "60", amount: "1,500" },
    { description: "Soybean oil", quantity: "5", unit: "l", unit_price: "180", amount: "900" },
  ],
  vat: null,
  service_charge: null,
  total: "২,৪০০",
};

const readReceipt = async (): Promise<ReceiptResult> => ({
  receipt: MOCK_RECEIPT,
  refused: false,
  usage: { ...zeroUsage(), inputTokens: 1500, outputTokens: 120 },
  model: MOCK_MODEL,
});

export const mockDriver: AiDriver = { provider: "mock", model: MOCK_MODEL, chat, readReceipt };
