/**
 * Resovia marketplace rules (the Guest app and resovia.app/stays): which
 * bookings carry a commission, how much a guest pays now (full or partial),
 * how long an unpaid booking holds its rooms, and how search text is matched.
 * Pure: no I/O.
 */
import { computeLineTax, roundBps, roundToUnit } from "../folio/math";
import type { BookingSource } from "../bookings/types";
import type { Paisa } from "../rates/types";

/* ---------- commission ---------- */

/**
 * Sources that pay Resovia a booking commission. Only bookings made through
 * the marketplace (web or Guest app) do; walk-ins, phone and reception
 * bookings, the property's own website, agents and OTAs are 0%.
 */
export const COMMISSIONABLE_SOURCES: ReadonlySet<BookingSource> = new Set(["marketplace"]);

export const commissionRateFor = (source: BookingSource, planBps: number) => {
  if (!Number.isInteger(planBps) || planBps < 0 || planBps > 10_000) {
    throw new Error("commission must be whole basis points between 0 and 10000");
  }
  return COMMISSIONABLE_SOURCES.has(source) ? planBps : 0;
};

/**
 * Commission on a booking: rate × room revenue after discounts, before VAT
 * and service charge (taxes are the government's and the staff's, not revenue).
 */
export const commissionAmount = (roomRevenue: Paisa, rateBps: number): Paisa => {
  if (!Number.isInteger(roomRevenue) || roomRevenue < 0) {
    throw new Error("room revenue must be whole, non-negative paisa");
  }
  return roundBps(roomRevenue, rateBps);
};

/* ---------- what the guest pays ---------- */

export type PaymentChoice = "full" | "partial";
export const PAYMENT_CHOICES: readonly PaymentChoice[] = ["full", "partial"];

/** Partial payment: this share of the stay total by default (30%). */
export const DEFAULT_DEPOSIT_BPS = 3_000;
export const MIN_DEPOSIT_BPS = 1_000;
export const MAX_DEPOSIT_BPS = 9_000;

/** Minutes an unpaid marketplace booking keeps its rooms before it is released. */
export const PAYMENT_HOLD_MINUTES = 30;

export type StayTaxes = { vatBps: number; serviceChargeBps: number; roundingUnit?: number };

/**
 * The stay total a guest sees: room price after discount plus service charge
 * and VAT the way the folio will post them, rounded to the property's unit.
 * The desk folio is the final word; this matches it for room-only stays.
 */
export const stayTotal = (roomRevenue: Paisa, taxes: StayTaxes) => {
  const tax = computeLineTax(
    roomRevenue,
    { serviceCharge: true, vat: true },
    { vatBps: taxes.vatBps, serviceChargeBps: taxes.serviceChargeBps },
  );
  const total = roundToUnit(tax.total, taxes.roundingUnit ?? 100);
  return { roomRevenue, serviceCharge: tax.serviceCharge, vat: tax.vat, total };
};

/** Whole taka, rounded up, so a partial payment never ends in paisa. */
const ceilTaka = (paisa: Paisa) => Math.ceil(paisa / 100) * 100;

/**
 * How much to charge now. Full = the stay total. Partial = the property's
 * share (10% to 90%), rounded up to whole taka, never more than the total.
 */
export const amountDueNow = (total: Paisa, choice: PaymentChoice, depositBps: number): Paisa => {
  if (!Number.isInteger(total) || total <= 0) throw new Error("total must be positive paisa");
  if (choice === "full") return total;
  if (
    !Number.isInteger(depositBps) ||
    depositBps < MIN_DEPOSIT_BPS ||
    depositBps > MAX_DEPOSIT_BPS
  ) {
    throw new Error(`partial share must be ${MIN_DEPOSIT_BPS} to ${MAX_DEPOSIT_BPS} basis points`);
  }
  return Math.min(total, Math.max(100, ceilTaka(roundBps(total, depositBps))));
};

export const balanceAtProperty = (total: Paisa, paid: Paisa): Paisa => Math.max(0, total - paid);

export const holdExpiresAt = (from: Date, minutes = PAYMENT_HOLD_MINUTES) =>
  new Date(from.getTime() + minutes * 60_000);

/* ---------- payment status shown to the guest ---------- */

export type MarketplaceBookingState =
  | "awaiting_payment"
  | "confirmed"
  | "expired"
  | "cancelled"
  | "checked_in"
  | "completed"
  | "no_show";

/** One state for the guest from the booking and its marketplace record. */
export const guestBookingState = (input: {
  bookingStatus: string;
  paymentState: "awaiting_payment" | "paid" | "expired" | "cancelled" | "property_confirmed";
}): MarketplaceBookingState => {
  if (input.paymentState === "expired") return "expired";
  if (input.bookingStatus === "cancelled") return "cancelled";
  if (input.paymentState === "awaiting_payment") return "awaiting_payment";
  if (input.bookingStatus === "checked_in") return "checked_in";
  if (input.bookingStatus === "checked_out") return "completed";
  if (input.bookingStatus === "no_show") return "no_show";
  return "confirmed";
};

/* ---------- search ---------- */

/** Popular destinations offered as chips; any city or area can be typed. */
export const POPULAR_CITIES: readonly { key: string; en: string; bn: string }[] = [
  { key: "dhaka", en: "Dhaka", bn: "ঢাকা" },
  { key: "coxs-bazar", en: "Cox's Bazar", bn: "কক্সবাজার" },
  { key: "sylhet", en: "Sylhet", bn: "সিলেট" },
  { key: "sreemangal", en: "Sreemangal", bn: "শ্রীমঙ্গল" },
  { key: "chattogram", en: "Chattogram", bn: "চট্টগ্রাম" },
  { key: "bandarban", en: "Bandarban", bn: "বান্দরবান" },
  { key: "rangamati", en: "Rangamati", bn: "রাঙ্গামাটি" },
  { key: "kuakata", en: "Kuakata", bn: "কুয়াকাটা" },
  { key: "khulna", en: "Khulna", bn: "খুলনা" },
  { key: "rajshahi", en: "Rajshahi", bn: "রাজশাহী" },
];

/**
 * Lower-case, apostrophes and punctuation dropped, spaces collapsed, Bangla
 * city names mapped to their English key so "কক্সবাজার" finds "Cox's Bazar".
 */
export const normalizePlace = (input: string | null | undefined): string => {
  const raw = (input ?? "").trim();
  if (!raw) return "";
  const city = POPULAR_CITIES.find((c) => c.bn === raw);
  const text = city ? city.en : raw;
  return text
    .toLowerCase()
    .normalize("NFKC")
    .replace(/['’`]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
};

/** A listing matches when every word of the query is in its city, area or name. */
export const placeMatches = (
  query: string,
  listing: { city: string | null; area: string | null; name: string },
): boolean => {
  const q = normalizePlace(query);
  if (!q) return true;
  const hay = normalizePlace([listing.city, listing.area, listing.name].filter(Boolean).join(" "));
  return q.split(" ").every((word) => hay.includes(word));
};

export const SEARCH_SORTS = ["recommended", "price_low", "price_high", "rating"] as const;
export type SearchSort = (typeof SEARCH_SORTS)[number];

export type RankedListing = {
  propertyId: string;
  fromPrice: Paisa | null;
  rating: number | null;
  reviewCount: number;
  available: boolean;
};

/**
 * Order search results. Bookable places first; then by the chosen sort.
 * "recommended" weighs rating by how many reviews back it, so one 5-star
 * review does not beat forty 4.6-star ones. Ties keep a stable order by id.
 */
export const sortListings = <T extends RankedListing>(
  items: readonly T[],
  sort: SearchSort,
): T[] => {
  const score = (x: T) => ((x.rating ?? 3.5) * x.reviewCount + 3.5 * 5) / (x.reviewCount + 5);
  const price = (x: T) => x.fromPrice ?? Number.MAX_SAFE_INTEGER;
  return [...items].sort((a, b) => {
    if (a.available !== b.available) return a.available ? -1 : 1;
    const d =
      sort === "price_low"
        ? price(a) - price(b)
        : sort === "price_high"
          ? price(b) - price(a)
          : sort === "rating"
            ? (b.rating ?? 0) - (a.rating ?? 0) || b.reviewCount - a.reviewCount
            : score(b) - score(a);
    return d || a.propertyId.localeCompare(b.propertyId);
  });
};

export const SEARCH_PAGE_SIZE = 20;
/** At most this many listings are priced for one search (each needs an availability run). */
export const SEARCH_MAX_CANDIDATES = 60;

/** A listing's address in the marketplace: lower-case letters, digits, hyphens. */
export const LISTING_SLUG = /^[a-z0-9]([a-z0-9-]{1,38})[a-z0-9]$/;

/** Guests split over the chosen rooms: at least one adult in each, then fill up. */
export const spreadParty = (
  rooms: readonly { roomTypeId: string; maxAdults: number; maxOccupancy: number }[],
  adults: number,
  children: number,
): { roomTypeId: string; adults: number; children: number }[] | null => {
  if (rooms.length === 0 || adults < rooms.length) return null;
  const out = rooms.map((r) => ({ roomTypeId: r.roomTypeId, adults: 1, children: 0 }));
  let a = adults - rooms.length;
  let c = children;
  rooms.forEach((r, i) => {
    const addA = Math.min(a, r.maxAdults - 1, r.maxOccupancy - 1);
    out[i]!.adults += addA;
    a -= addA;
    const addC = Math.min(c, r.maxOccupancy - out[i]!.adults);
    out[i]!.children += addC;
    c -= addC;
  });
  return a === 0 && c === 0 ? out : null;
};
