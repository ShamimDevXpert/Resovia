import { addDays, diffDays, type IsoDate } from "../rates/dates";

/**
 * Meal plans on bookings and the kitchen's daily count. A night on date D
 * includes that day's lunch and dinner and the next morning's breakfast, so
 * for a stay [checkIn, checkOut):
 *   breakfast is served on checkIn < D <= checkOut,
 *   lunch and dinner on checkIn <= D < checkOut.
 * Money is integer paisa.
 */

export type Label = { en: string; bn: string };

export const MEALS = ["breakfast", "lunch", "dinner"] as const;
export type Meal = (typeof MEALS)[number];

export const MEAL_LABELS: Record<Meal, Label> = {
  breakfast: { en: "Breakfast", bn: "সকালের নাস্তা" },
  lunch: { en: "Lunch", bn: "দুপুরের খাবার" },
  dinner: { en: "Dinner", bn: "রাতের খাবার" },
};

export type MealFlags = { breakfast: boolean; lunch: boolean; dinner: boolean };

/** Plans a new property starts with. Prices are 0 (included in the room rate) until set. */
export const DEFAULT_MEAL_PLANS: readonly ({ code: string; name: Label } & MealFlags)[] = [
  {
    code: "EP",
    name: { en: "Room only", bn: "শুধু রুম" },
    breakfast: false,
    lunch: false,
    dinner: false,
  },
  {
    code: "CP",
    name: { en: "Bed & breakfast", bn: "রুম ও সকালের নাস্তা" },
    breakfast: true,
    lunch: false,
    dinner: false,
  },
  {
    code: "MAP",
    name: { en: "Half board", bn: "হাফ বোর্ড" },
    breakfast: true,
    lunch: false,
    dinner: true,
  },
  {
    code: "AP",
    name: { en: "Full board", bn: "ফুল বোর্ড" },
    breakfast: true,
    lunch: true,
    dinner: true,
  },
];

export const isMealServedOn = (
  meal: Meal,
  stay: { checkIn: IsoDate; checkOut: IsoDate },
  date: IsoDate,
): boolean =>
  meal === "breakfast"
    ? stay.checkIn < date && date <= stay.checkOut
    : stay.checkIn <= date && date < stay.checkOut;

export type MealStay = MealFlags & {
  bookingId: string;
  code: string;
  guestName: string;
  rooms: string[];
  planCode: string;
  checkIn: IsoDate;
  checkOut: IsoDate;
  adults: number;
  children: number;
  status: string;
};

export type MealCount = {
  meal: Meal;
  adults: number;
  children: number;
  total: number;
  /** Covers by plan code, e.g. { CP: 6, AP: 4 }. */
  byPlan: Record<string, number>;
  bookings: {
    bookingId: string;
    code: string;
    guestName: string;
    rooms: string[];
    adults: number;
    children: number;
    planCode: string;
  }[];
};

/** Covers per meal on a date. Cancelled and no-show stays never count. */
export const mealCounts = (stays: readonly MealStay[], date: IsoDate): MealCount[] =>
  MEALS.map((meal) => {
    const out: MealCount = { meal, adults: 0, children: 0, total: 0, byPlan: {}, bookings: [] };
    for (const s of stays) {
      if (s.status === "cancelled" || s.status === "no_show") continue;
      if (!s[meal] || !isMealServedOn(meal, s, date)) continue;
      out.adults += s.adults;
      out.children += s.children;
      out.byPlan[s.planCode] = (out.byPlan[s.planCode] ?? 0) + s.adults + s.children;
      out.bookings.push({
        bookingId: s.bookingId,
        code: s.code,
        guestName: s.guestName,
        rooms: s.rooms,
        adults: s.adults,
        children: s.children,
        planCode: s.planCode,
      });
    }
    out.total = out.adults + out.children;
    out.bookings.sort((a, b) =>
      (a.rooms[0] ?? "~").localeCompare(b.rooms[0] ?? "~", "en", { numeric: true }),
    );
    return out;
  });

/**
 * What a plan costs for a whole stay: nights × (adults × adult price +
 * children × child price). Zero when the plan is included in the room rate.
 */
export const mealPlanCharge = (input: {
  checkIn: IsoDate;
  checkOut: IsoDate;
  adults: number;
  children: number;
  priceAdultPaisa: number;
  priceChildPaisa: number;
}): { nights: number; amount: number } => {
  const nights = Math.max(0, diffDays(input.checkIn, input.checkOut));
  const perNight = input.adults * input.priceAdultPaisa + input.children * input.priceChildPaisa;
  return { nights, amount: nights * perNight };
};

export const mealPlanLineDescription = (
  plan: { code: string; name: string },
  nights: number,
  adults: number,
  children: number,
) =>
  `Meal plan ${plan.code} (${plan.name}) · ${nights} night${nights === 1 ? "" : "s"} · ${adults} adult${adults === 1 ? "" : "s"}${children ? ` + ${children} child${children === 1 ? "" : "ren"}` : ""}`;

/** The dates a stay's kitchen list covers, for a week view. */
export const weekFrom = (date: IsoDate): IsoDate[] =>
  Array.from({ length: 7 }, (_, i) => addDays(date, i));
