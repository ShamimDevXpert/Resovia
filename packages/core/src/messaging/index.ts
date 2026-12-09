/**
 * Communication Center rules: guest message events, channels, built-in
 * templates in English and Bangla, placeholder rendering, SMS length and when
 * each automatic message is due. Pure: no I/O.
 */
import { addDays, type IsoDate } from "../rates/dates";

export const MESSAGE_EVENTS = [
  "booking_confirmed",
  "pre_arrival",
  "check_out_thank_you",
  "review_request",
] as const;
export type MessageEvent = (typeof MESSAGE_EVENTS)[number];

export const MESSAGE_CHANNELS = ["sms", "whatsapp", "email"] as const;
export type MessageChannel = (typeof MESSAGE_CHANNELS)[number];

export const MESSAGE_LOCALES = ["en", "bn"] as const;
export type MessageLocale = (typeof MESSAGE_LOCALES)[number];

export const DELIVERY_STATUSES = ["queued", "sent", "failed", "skipped"] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export const isMessageEvent = (v: string): v is MessageEvent =>
  (MESSAGE_EVENTS as readonly string[]).includes(v);
export const isMessageChannel = (v: string): v is MessageChannel =>
  (MESSAGE_CHANNELS as readonly string[]).includes(v);

/** Placeholders a template may use. Anything else is refused on save. */
export const TEMPLATE_VARIABLES = [
  "guest_name",
  "property_name",
  "property_phone",
  "booking_code",
  "check_in",
  "check_out",
  "check_in_time",
  "check_out_time",
  "nights",
  "room_type",
  "total",
  "balance_due",
  "portal_link",
  "review_link",
  "website_link",
] as const;
export type TemplateVariable = (typeof TEMPLATE_VARIABLES)[number];
export type TemplateVars = Partial<Record<TemplateVariable, string>>;

const PLACEHOLDER = /\{\{\s*([a-z_]+)\s*\}\}/g;

/** Placeholders used in a text that are not in TEMPLATE_VARIABLES. */
export const unknownPlaceholders = (text: string): string[] => {
  const bad = new Set<string>();
  for (const m of text.matchAll(PLACEHOLDER)) {
    if (!(TEMPLATE_VARIABLES as readonly string[]).includes(m[1]!)) bad.add(m[1]!);
  }
  return [...bad];
};

/** Fill `{{name}}` placeholders. A missing value renders as an empty string. */
export const renderTemplate = (text: string, vars: TemplateVars): string =>
  text
    .replace(PLACEHOLDER, (_, name: string) => vars[name as TemplateVariable] ?? "")
    .replace(/[ \t]{2,}/g, " ")
    .trim();

/** Characters in the GSM 03.38 basic set (plus the extension table, counted as two). */
const GSM_BASIC =
  "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà";
const GSM_EXTENDED = "^{}\\[~]|€";

export type SmsLength = {
  encoding: "gsm7" | "ucs2";
  /** Characters as the network counts them (extension characters count twice). */
  units: number;
  segments: number;
  perSegment: number;
};

/**
 * How many SMS parts a text takes. Bangla needs UCS-2: 70 characters in one
 * part, 67 per part once split. Plain English fits 160, then 153 per part.
 */
export const smsLength = (text: string): SmsLength => {
  let units = 0;
  let gsm = true;
  for (const ch of text) {
    if (GSM_BASIC.includes(ch)) units += 1;
    else if (GSM_EXTENDED.includes(ch)) units += 2;
    else {
      gsm = false;
      break;
    }
  }
  if (gsm) {
    const segments = units === 0 ? 0 : units <= 160 ? 1 : Math.ceil(units / 153);
    return { encoding: "gsm7", units, segments, perSegment: segments > 1 ? 153 : 160 };
  }
  // UTF-16 code units: Bangla letters are one unit each.
  const u = text.length;
  const segments = u === 0 ? 0 : u <= 70 ? 1 : Math.ceil(u / 67);
  return { encoding: "ucs2", units: u, segments, perSegment: segments > 1 ? 67 : 70 };
};

/** SMS longer than this many parts is refused on save: it costs too much per guest. */
export const MAX_SMS_SEGMENTS = 6;
export const MAX_TEMPLATE_LENGTH = 2000;

export type TemplateText = { subject: string | null; body: string };

const en = (subject: string | null, body: string): TemplateText => ({ subject, body });

/** Built-in texts used until a property saves its own. */
export const DEFAULT_TEMPLATES: Record<
  MessageEvent,
  Record<MessageChannel, Record<MessageLocale, TemplateText>>
> = {
  booking_confirmed: {
    sms: {
      en: en(
        null,
        "Dear {{guest_name}}, your booking {{booking_code}} at {{property_name}} is confirmed for {{check_in}} to {{check_out}}. Questions: {{property_phone}}",
      ),
      bn: en(
        null,
        "প্রিয় {{guest_name}}, {{property_name}}-এ আপনার বুকিং {{booking_code}} নিশ্চিত হয়েছে ({{check_in}} থেকে {{check_out}})। যোগাযোগ: {{property_phone}}",
      ),
    },
    whatsapp: {
      en: en(
        null,
        "Hello {{guest_name}}! Your booking {{booking_code}} at {{property_name}} is confirmed.\nArrival: {{check_in}} from {{check_in_time}}\nDeparture: {{check_out}} by {{check_out_time}}\nChat with us any time: {{portal_link}}",
      ),
      bn: en(
        null,
        "আসসালামু আলাইকুম {{guest_name}}! {{property_name}}-এ আপনার বুকিং {{booking_code}} নিশ্চিত হয়েছে।\nআগমন: {{check_in}}, {{check_in_time}} থেকে\nপ্রস্থান: {{check_out}}, {{check_out_time}}-এর মধ্যে\nযেকোনো সময় কথা বলুন: {{portal_link}}",
      ),
    },
    email: {
      en: en(
        "Your booking {{booking_code}} at {{property_name}} is confirmed",
        "Dear {{guest_name}},\n\nThank you for choosing {{property_name}}. Your booking is confirmed.\n\nBooking: {{booking_code}}\nRoom: {{room_type}}\nArrival: {{check_in}} (check-in from {{check_in_time}})\nDeparture: {{check_out}} (check-out by {{check_out_time}})\nNights: {{nights}}\nTotal: {{total}}\nBalance due: {{balance_due}}\n\nYou can message us about your stay here: {{portal_link}}\n\nSee you soon,\n{{property_name}}\n{{property_phone}}",
      ),
      bn: en(
        "{{property_name}}-এ আপনার বুকিং {{booking_code}} নিশ্চিত হয়েছে",
        "প্রিয় {{guest_name}},\n\n{{property_name}} বেছে নেওয়ার জন্য ধন্যবাদ। আপনার বুকিং নিশ্চিত হয়েছে।\n\nবুকিং: {{booking_code}}\nরুম: {{room_type}}\nআগমন: {{check_in}} ({{check_in_time}} থেকে চেক-ইন)\nপ্রস্থান: {{check_out}} ({{check_out_time}}-এর মধ্যে চেক-আউট)\nরাত: {{nights}}\nমোট: {{total}}\nবাকি: {{balance_due}}\n\nআপনার থাকা নিয়ে এখানে আমাদের লিখুন: {{portal_link}}\n\nশীঘ্রই দেখা হবে,\n{{property_name}}\n{{property_phone}}",
      ),
    },
  },
  pre_arrival: {
    sms: {
      en: en(
        null,
        "Hi {{guest_name}}, we look forward to welcoming you at {{property_name}} on {{check_in}}. Check-in from {{check_in_time}}. Need anything? {{portal_link}}",
      ),
      bn: en(
        null,
        "{{guest_name}}, {{check_in}} তারিখে {{property_name}}-এ আপনাকে স্বাগত জানাতে আমরা অপেক্ষায়। চেক-ইন {{check_in_time}} থেকে। কিছু লাগলে: {{portal_link}}",
      ),
    },
    whatsapp: {
      en: en(
        null,
        "Hi {{guest_name}}, see you on {{check_in}} at {{property_name}}! Check-in starts at {{check_in_time}}. Tell us your arrival time or any request here: {{portal_link}}",
      ),
      bn: en(
        null,
        "{{guest_name}}, {{check_in}} তারিখে {{property_name}}-এ দেখা হবে! চেক-ইন শুরু {{check_in_time}}-এ। পৌঁছানোর সময় বা কোনো অনুরোধ এখানে জানান: {{portal_link}}",
      ),
    },
    email: {
      en: en(
        "See you soon at {{property_name}}",
        "Dear {{guest_name}},\n\nYour stay at {{property_name}} starts on {{check_in}}. Check-in is from {{check_in_time}}.\n\nLet us know your arrival time or any special request: {{portal_link}}\n\nWarm regards,\n{{property_name}}\n{{property_phone}}",
      ),
      bn: en(
        "শীঘ্রই {{property_name}}-এ দেখা হবে",
        "প্রিয় {{guest_name}},\n\n{{check_in}} তারিখে {{property_name}}-এ আপনার থাকা শুরু। চেক-ইন {{check_in_time}} থেকে।\n\nপৌঁছানোর সময় বা বিশেষ অনুরোধ জানান: {{portal_link}}\n\nশুভেচ্ছা,\n{{property_name}}\n{{property_phone}}",
      ),
    },
  },
  check_out_thank_you: {
    sms: {
      en: en(
        null,
        "Thank you for staying at {{property_name}}, {{guest_name}}. Safe travels and we hope to see you again!",
      ),
      bn: en(
        null,
        "{{property_name}}-এ থাকার জন্য ধন্যবাদ, {{guest_name}}। নিরাপদে ফিরুন, আবার দেখা হবে!",
      ),
    },
    whatsapp: {
      en: en(
        null,
        "Thank you for staying with us, {{guest_name}}! It was a pleasure hosting you at {{property_name}}. Safe travels.",
      ),
      bn: en(
        null,
        "আমাদের সাথে থাকার জন্য ধন্যবাদ, {{guest_name}}! {{property_name}}-এ আপনাকে পেয়ে আমরা আনন্দিত। নিরাপদে ফিরুন।",
      ),
    },
    email: {
      en: en(
        "Thank you for staying at {{property_name}}",
        "Dear {{guest_name}},\n\nThank you for staying with us from {{check_in}} to {{check_out}}. We hope you enjoyed your time at {{property_name}}.\n\nBook your next stay directly with us: {{website_link}}\n\nWith thanks,\n{{property_name}}",
      ),
      bn: en(
        "{{property_name}}-এ থাকার জন্য ধন্যবাদ",
        "প্রিয় {{guest_name}},\n\n{{check_in}} থেকে {{check_out}} পর্যন্ত আমাদের সাথে থাকার জন্য ধন্যবাদ। আশা করি {{property_name}}-এ আপনার সময় ভালো কেটেছে।\n\nপরের বার সরাসরি আমাদের কাছে বুক করুন: {{website_link}}\n\nধন্যবাদান্তে,\n{{property_name}}",
      ),
    },
  },
  review_request: {
    sms: {
      en: en(
        null,
        "{{guest_name}}, how was your stay at {{property_name}}? Please rate us, it takes 30 seconds: {{review_link}}",
      ),
      bn: en(
        null,
        "{{guest_name}}, {{property_name}}-এ আপনার থাকা কেমন ছিল? ৩০ সেকেন্ডে রেটিং দিন: {{review_link}}",
      ),
    },
    whatsapp: {
      en: en(
        null,
        "Hi {{guest_name}}, we'd love to hear how your stay at {{property_name}} went. Leave a quick review here: {{review_link}}",
      ),
      bn: en(
        null,
        "{{guest_name}}, {{property_name}}-এ আপনার অভিজ্ঞতা জানতে চাই। এখানে একটি ছোট রিভিউ দিন: {{review_link}}",
      ),
    },
    email: {
      en: en(
        "How was your stay at {{property_name}}?",
        "Dear {{guest_name}},\n\nThank you again for staying at {{property_name}}. Would you take a moment to tell us how it went?\n\n{{review_link}}\n\nYour feedback helps us and future guests.\n\n{{property_name}}",
      ),
      bn: en(
        "{{property_name}}-এ আপনার থাকা কেমন ছিল?",
        "প্রিয় {{guest_name}},\n\n{{property_name}}-এ থাকার জন্য আবারও ধন্যবাদ। কেমন কেটেছে তা জানাতে এক মিনিট সময় দেবেন?\n\n{{review_link}}\n\nআপনার মতামত আমাদের এবং ভবিষ্যৎ অতিথিদের সাহায্য করে।\n\n{{property_name}}",
      ),
    },
  },
};

/** Automation settings for one event at one property. */
export type AutomationSettings = {
  enabled: boolean;
  channels: MessageChannel[];
  /**
   * pre_arrival: days before arrival (sent at `sendTime` local).
   * review_request: hours after check-out.
   * Others: unused (sent at once).
   */
  offset: number;
  /** HH:MM local, pre-arrival only. */
  sendTime: string;
};

export const DEFAULT_AUTOMATIONS: Record<MessageEvent, AutomationSettings> = {
  booking_confirmed: { enabled: false, channels: ["sms", "email"], offset: 0, sendTime: "10:00" },
  pre_arrival: { enabled: false, channels: ["sms"], offset: 1, sendTime: "10:00" },
  check_out_thank_you: { enabled: false, channels: ["email"], offset: 0, sendTime: "10:00" },
  review_request: { enabled: false, channels: ["sms", "email"], offset: 24, sendTime: "10:00" },
};

export const OFFSET_LIMITS: Record<MessageEvent, { min: number; max: number }> = {
  booking_confirmed: { min: 0, max: 0 },
  pre_arrival: { min: 1, max: 14 },
  check_out_thank_you: { min: 0, max: 0 },
  review_request: { min: 1, max: 168 },
};

/** Messages for stays older than this are never sent late (a catch-up after an outage). */
export const STALE_AFTER_HOURS = 72;

export type StayFacts = {
  status: "tentative" | "confirmed" | "checked_in" | "checked_out" | "cancelled" | "no_show";
  createdAt: Date;
  checkIn: IsoDate;
  checkedOutAt: Date | null;
};

/**
 * When an automatic message for this stay becomes due, or null when it never
 * will (wrong status, before the automation was switched on, or too old).
 * `localDateTime` turns a property-local date and HH:MM into an instant.
 */
export const dueAt = (
  event: MessageEvent,
  stay: StayFacts,
  settings: Pick<AutomationSettings, "offset" | "sendTime"> & { enabledAt: Date },
  localDateTime: (date: IsoDate, time: string) => Date,
): Date | null => {
  const H = 3_600_000;
  switch (event) {
    case "booking_confirmed": {
      if (stay.status !== "confirmed" && stay.status !== "checked_in") return null;
      if (stay.createdAt < settings.enabledAt) return null;
      return stay.createdAt;
    }
    case "pre_arrival": {
      if (stay.status !== "confirmed") return null;
      const at = localDateTime(addDays(stay.checkIn, -settings.offset), settings.sendTime);
      // A booking made after the usual send time still gets it, right away.
      const due = at < stay.createdAt ? stay.createdAt : at;
      const arrival = localDateTime(stay.checkIn, "23:59");
      if (due > arrival) return null;
      if (due < settings.enabledAt && arrival < settings.enabledAt) return null;
      return due < settings.enabledAt ? settings.enabledAt : due;
    }
    case "check_out_thank_you":
    case "review_request": {
      if (stay.status !== "checked_out" || !stay.checkedOutAt) return null;
      if (stay.checkedOutAt < settings.enabledAt) return null;
      const delay = event === "review_request" ? settings.offset * H : 0;
      return new Date(stay.checkedOutAt.getTime() + delay);
    }
  }
};

/** Whether a due message is still worth sending at `now`. */
export const isSendable = (due: Date, now: Date): boolean =>
  due <= now && now.getTime() - due.getTime() <= STALE_AFTER_HOURS * 3_600_000;

/** Bangladesh numbers to E.164: 01XXXXXXXXX → +8801XXXXXXXXX. Others kept if already +E.164. */
export const normalizePhone = (raw: string | null | undefined): string | null => {
  if (!raw) return null;
  const digits = raw.replace(/[^\d+]/g, "");
  if (/^\+\d{8,15}$/.test(digits)) return digits;
  if (/^01[3-9]\d{8}$/.test(digits)) return `+88${digits}`;
  if (/^8801[3-9]\d{8}$/.test(digits)) return `+${digits}`;
  return null;
};

export const isEmail = (v: string | null | undefined): v is string =>
  !!v && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);

/** Where a channel delivers for a guest, or why it can't. */
export const recipientFor = (
  channel: MessageChannel,
  guest: { phone: string | null; email: string | null },
): { ok: true; to: string } | { ok: false; reason: "no_phone" | "no_email" } => {
  if (channel === "email") {
    return isEmail(guest.email) ? { ok: true, to: guest.email } : { ok: false, reason: "no_email" };
  }
  const phone = normalizePhone(guest.phone);
  return phone ? { ok: true, to: phone } : { ok: false, reason: "no_phone" };
};

/** Language for a guest: their saved preference, else the property's default. */
export const localeFor = (
  preferences: Record<string, unknown> | null | undefined,
  fallback: MessageLocale,
): MessageLocale => {
  const lang = preferences?.language;
  return lang === "bn" || lang === "en" ? lang : fallback;
};

/** Text for one event/channel/locale: the property's own if saved, else the built-in one. */
export const templateFor = (
  event: MessageEvent,
  channel: MessageChannel,
  locale: MessageLocale,
  saved: { event: string; channel: string; locale: string; subject: string | null; body: string }[],
): TemplateText & { custom: boolean } => {
  const own = saved.find((t) => t.event === event && t.channel === channel && t.locale === locale);
  if (own) return { subject: own.subject, body: own.body, custom: true };
  return { ...DEFAULT_TEMPLATES[event][channel][locale], custom: false };
};

export type TemplateProblem =
  | { code: "empty" }
  | { code: "too_long"; max: number }
  | { code: "unknown_placeholder"; names: string[] }
  | { code: "too_many_segments"; segments: number; max: number }
  | { code: "subject_required" };

/** Checks a template before it is saved. */
export const checkTemplate = (
  channel: MessageChannel,
  text: { subject: string | null; body: string },
): TemplateProblem | null => {
  const body = text.body.trim();
  if (!body) return { code: "empty" };
  if (body.length > MAX_TEMPLATE_LENGTH) return { code: "too_long", max: MAX_TEMPLATE_LENGTH };
  if (channel === "email" && !text.subject?.trim()) return { code: "subject_required" };
  const names = unknownPlaceholders(`${text.subject ?? ""} ${body}`);
  if (names.length) return { code: "unknown_placeholder", names };
  if (channel === "sms") {
    // Measure with typical values so links and names count.
    const sample = renderTemplate(body, SAMPLE_VARS.en);
    const { segments } = smsLength(sample);
    if (segments > MAX_SMS_SEGMENTS)
      return { code: "too_many_segments", segments, max: MAX_SMS_SEGMENTS };
  }
  return null;
};

/** Example values for the template preview. */
export const SAMPLE_VARS: Record<MessageLocale, Required<TemplateVars>> = {
  en: {
    guest_name: "Nusrat Jahan",
    property_name: "Your Hotel",
    property_phone: "+8801700000000",
    booking_code: "BK-0042",
    check_in: "12 Dec 2026",
    check_out: "14 Dec 2026",
    check_in_time: "14:00",
    check_out_time: "12:00",
    nights: "2",
    room_type: "Deluxe King",
    total: "৳12,500",
    balance_due: "৳12,500",
    portal_link: "https://yourhotel.resovia.app/stay/abc123",
    review_link: "https://yourhotel.resovia.app/review/abc123",
    website_link: "https://yourhotel.resovia.app",
  },
  bn: {
    guest_name: "নুসরাত জাহান",
    property_name: "আপনার হোটেল",
    property_phone: "+8801700000000",
    booking_code: "BK-0042",
    check_in: "১২ ডিসে ২০২৬",
    check_out: "১৪ ডিসে ২০২৬",
    check_in_time: "১৪:০০",
    check_out_time: "১২:০০",
    nights: "২",
    room_type: "ডিলাক্স কিং",
    total: "৳১২,৫০০",
    balance_due: "৳১২,৫০০",
    portal_link: "https://yourhotel.resovia.app/stay/abc123",
    review_link: "https://yourhotel.resovia.app/review/abc123",
    website_link: "https://yourhotel.resovia.app",
  },
};

/** One delivery per stay, event and channel: the key makes a repeat sweep a no-op. */
export const dedupeKey = (event: MessageEvent, bookingId: string, channel: MessageChannel) =>
  `${event}:${bookingId}:${channel}`;

/* ---------- reviews ---------- */

export const REVIEW_MAX_COMMENT = 2000;

export type ReviewSummary = {
  count: number;
  average: number | null;
  /** Count of 1★ … 5★. */
  histogram: [number, number, number, number, number];
};

export const summarizeReviews = (ratings: number[]): ReviewSummary => {
  const histogram: ReviewSummary["histogram"] = [0, 0, 0, 0, 0];
  let sum = 0;
  for (const r of ratings) {
    const i = Math.min(5, Math.max(1, Math.round(r))) - 1;
    histogram[i]! += 1;
    sum += r;
  }
  return {
    count: ratings.length,
    average: ratings.length ? Math.round((sum / ratings.length) * 10) / 10 : null,
    histogram,
  };
};
