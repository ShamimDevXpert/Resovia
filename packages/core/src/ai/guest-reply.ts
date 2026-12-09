import { fromBanglaDigits } from "./receipt";

/**
 * A reply drafted for a guest is checked before a person can approve it: it
 * must not carry a link, phone number or amount that is not already in the
 * property's profile or the booking. Those would be the marks of a reply that
 * a guest's own message steered. Staff edit the draft to clear a flag.
 */

export const GUEST_REPLY_FLAGS = ["link", "phone", "amount", "too_long", "empty"] as const;
export type GuestReplyFlag = (typeof GUEST_REPLY_FLAGS)[number];

export type ReplyAllowList = {
  /** Hostnames the property owns (website, booking site). */
  hosts?: readonly string[];
  /** Property and booking phone numbers. */
  phones?: readonly string[];
  /** Amounts from the booking (total, paid, balance) in paisa. */
  amountsPaisa?: readonly number[];
};

const URL_RE =
  /\b(?:https?:\/\/|www\.)[^\s<>"']+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|app|io|bd|xyz|info|link|ly|me|co)(?:\/[^\s]*)?/gi;
const PHONE_RE = /(?:\+?\d[\d\s-]{6,}\d)/g;
const AMOUNT_RE =
  /(?:৳|tk\.?|taka|bdt|টাকা)\s*([\d,]+(?:\.\d{1,2})?)|([\d,]+(?:\.\d{1,2})?)\s*(?:৳|tk\b|taka|bdt|টাকা)/gi;

const digits = (s: string) => s.replace(/\D/g, "");
/** Bangladesh numbers with or without +88. */
const phoneKey = (s: string) => {
  const d = digits(s);
  return d.startsWith("88") && d.length === 13 ? d.slice(2) : d;
};

const hostOf = (input: string): string => {
  const raw = input.replace(/[.,;:!?)\]]+$/, "");
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `http://${raw}`;
  try {
    return new URL(withScheme).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return raw.toLowerCase();
  }
};

const amountToPaisa = (s: string): number | null => {
  const clean = s.replace(/,/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  const [whole, frac = ""] = clean.split(".");
  return Number(whole) * 100 + Number(frac.padEnd(2, "0"));
};

export const checkGuestReply = (body: string, allow: ReplyAllowList = {}): GuestReplyFlag[] => {
  const flags = new Set<GuestReplyFlag>();
  const text = fromBanglaDigits(body).trim();
  if (!text) flags.add("empty");
  if (text.length > 2000) flags.add("too_long");
  const hosts = new Set((allow.hosts ?? []).map((h) => h.toLowerCase().replace(/^www\./, "")));
  for (const m of text.match(URL_RE) ?? []) {
    const h = hostOf(m);
    const ok = [...hosts].some((a) => h === a || h.endsWith(`.${a}`));
    if (!ok) flags.add("link");
  }
  const phones = new Set((allow.phones ?? []).map(phoneKey));
  for (const m of text.match(PHONE_RE) ?? []) {
    if (digits(m).length < 7 || /^\d{4}-\d{2}-\d{2}$/.test(m.trim())) continue;
    if (!phones.has(phoneKey(m))) flags.add("phone");
  }
  const amounts = new Set(allow.amountsPaisa ?? []);
  for (const m of text.matchAll(AMOUNT_RE)) {
    const p = amountToPaisa(m[1] ?? m[2] ?? "");
    if (p === null || !amounts.has(p)) flags.add("amount");
  }
  return GUEST_REPLY_FLAGS.filter((f) => flags.has(f));
};
