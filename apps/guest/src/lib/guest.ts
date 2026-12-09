/*
 * Pure helpers for the guest app: dates, the search query, the room cart and
 * what comes back from the payment page. No React Native imports, so Vitest
 * covers them.
 */
import {
  amountDueNow,
  spreadParty,
  stayTotal,
  type PaymentChoice,
} from "@resovia/core/marketplace";
import type { PropertyResponse, RoomOffer, TripState } from "./types";
import type { Tone } from "./theme";

export type Stay = { checkIn: string; nights: number; adults: number; children: number };

/** YYYY-MM-DD plus n calendar days. */
export const addDays = (iso: string, n: number): string => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Today in Bangladesh (the marketplace's home time zone). */
export const todayInDhaka = (now = new Date()): string =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(now);

/** Tomorrow, one night, two adults. */
export const defaultStay = (today: string): Stay => ({
  checkIn: addDays(today, 1),
  nights: 1,
  adults: 2,
  children: 0,
});

export const MAX_NIGHTS = 30;

/** Keep a stay inside what the server takes (today..+365, 1-30 nights, 1-20 adults). */
export const clampStay = (s: Stay, today: string): Stay => ({
  checkIn:
    s.checkIn < today ? today : s.checkIn > addDays(today, 365) ? addDays(today, 365) : s.checkIn,
  nights: Math.min(MAX_NIGHTS, Math.max(1, Math.round(s.nights))),
  adults: Math.min(20, Math.max(1, Math.round(s.adults))),
  children: Math.min(10, Math.max(0, Math.round(s.children))),
});

/** Query for GET /marketplace/search and GET /marketplace/properties/{slug}. */
export const stayQuery = (s: Stay) => ({
  checkIn: s.checkIn,
  checkOut: addDays(s.checkIn, s.nights),
  adults: s.adults,
  children: s.children,
});

export type Cart = Record<string, number>;

/** Start with the first room type that fits the party, as many as it needs. */
export const initialCart = (rooms: RoomOffer[]): Cart => {
  const first = rooms.find((r) => r.available && r.fitsParty);
  return first ? { [first.id]: Math.min(first.free, first.roomsNeeded) } : {};
};

export const setCount = (cart: Cart, room: RoomOffer, n: number): Cart => ({
  ...cart,
  [room.id]: Math.max(0, Math.min(room.free, n)),
});

/** What the guest pays: totals, the amount due now and the rooms with the party spread over them. */
export const quoteCart = (
  data: Pick<PropertyResponse, "property" | "payment" | "availability">,
  cart: Cart,
  party: { adults: number; children: number },
  choice: PaymentChoice,
) => {
  const offers = data.availability?.rooms ?? [];
  const chosen = offers.flatMap((r) =>
    Array.from({ length: cart[r.id] ?? 0 }, () => ({
      roomTypeId: r.id,
      maxAdults: r.maxAdults,
      maxOccupancy: r.maxOccupancy,
    })),
  );
  const rooms = chosen.length ? spreadParty(chosen, party.adults, party.children) : null;
  const roomRevenue = offers.reduce((sum, r) => sum + (cart[r.id] ?? 0) * r.subtotal, 0);
  if (!rooms || roomRevenue <= 0) return null;
  const totals = stayTotal(roomRevenue, {
    vatBps: data.property.vatBps,
    serviceChargeBps: data.property.serviceChargeBps,
    roundingUnit: data.property.roundingUnit,
  });
  const effective: PaymentChoice = data.payment.allowPartial ? choice : "full";
  return {
    rooms,
    roomRevenue,
    total: totals.total,
    choice: effective,
    dueNow: amountDueNow(totals.total, effective, data.payment.depositBps),
  };
};

export type PaymentOutcome = "succeeded" | "failed" | "cancelled" | "pending";

/** Read resovia-guest://trips/<id>?payment=<outcome> (or a web /stays/trips URL). */
export const parseReturnUrl = (
  url: string,
): { bookingId: string | null; outcome: PaymentOutcome | null } => {
  const m = /trips\/([0-9a-f-]{36})?/i.exec(url);
  const p = /[?&]payment=([a-z]+)/i.exec(url)?.[1]?.toLowerCase();
  const outcome =
    p === "succeeded" || p === "failed" || p === "cancelled" || p === "pending" ? p : null;
  return { bookingId: m?.[1] ?? null, outcome };
};

export const TRIP_TONE: Record<TripState, Tone> = {
  awaiting_payment: "warning",
  confirmed: "success",
  checked_in: "info",
  completed: "neutral",
  expired: "neutral",
  cancelled: "danger",
  no_show: "danger",
};

/** Minutes left on a hold, never below zero. */
export const minutesLeft = (holdExpiresAt: string | null, now = Date.now()) =>
  holdExpiresAt ? Math.max(0, Math.ceil((Date.parse(holdExpiresAt) - now) / 60_000)) : 0;
