import { clampStay, defaultStay, type Stay } from "./guest";

/** A stay carried between screens as route params (strings). */
export const stayParams = (s: Stay) => ({
  checkIn: s.checkIn,
  nights: String(s.nights),
  adults: String(s.adults),
  children: String(s.children),
});

export const stayFromParams = (
  p: Partial<Record<"checkIn" | "nights" | "adults" | "children", string | string[]>>,
  today: string,
): Stay => {
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const base = defaultStay(today);
  const checkIn = one(p.checkIn);
  return clampStay(
    {
      checkIn: checkIn && /^\d{4}-\d{2}-\d{2}$/.test(checkIn) ? checkIn : base.checkIn,
      nights: Number(one(p.nights)) || base.nights,
      adults: Number(one(p.adults)) || base.adults,
      children: Number(one(p.children)) || 0,
    },
    today,
  );
};
