/**
 * Cashbox rules shared by the database layer, the API and the screens.
 * Money is integer paisa. Entries are append-only: a correction is a reversal
 * entry with the opposite direction and the same category, so every category
 * nets out on its own and "where cash came from / went" stays truthful.
 */

export const CASHBOX_KINDS = ["front_desk", "restaurant"] as const;
export type CashboxKind = (typeof CASHBOX_KINDS)[number];

export const CASH_DIRECTIONS = ["in", "out"] as const;
export type CashDirection = (typeof CASH_DIRECTIONS)[number];

/** Each category belongs to one side of the drawer. */
export const CASH_IN_CATEGORIES = [
  "room_payment",
  "other_services",
  "restaurant_sales",
  "handover_in",
  "float_top_up",
  "other_in",
] as const;
export const CASH_OUT_CATEGORIES = [
  "refund",
  "petty_expense",
  "supplier_payment",
  "staff_advance",
  "owner_withdrawal",
  "bank_deposit",
  "handover_out",
  "other_out",
] as const;
export const CASH_CATEGORIES = [...CASH_IN_CATEGORIES, ...CASH_OUT_CATEGORIES] as const;
export type CashInCategory = (typeof CASH_IN_CATEGORIES)[number];
export type CashOutCategory = (typeof CASH_OUT_CATEGORIES)[number];
export type CashCategory = (typeof CASH_CATEGORIES)[number];

/**
 * Categories the system posts itself: payments and refunds come from the
 * Payments module, restaurant sales from the POS (Restaurant & bar), handovers
 * from the handover action. Staff cannot pick them in the Cash in / Cash out dialogs.
 */
export const SYSTEM_CATEGORIES: readonly CashCategory[] = [
  "room_payment",
  "restaurant_sales",
  "refund",
  "handover_in",
  "handover_out",
];

export const isCashCategory = (v: string): v is CashCategory =>
  (CASH_CATEGORIES as readonly string[]).includes(v);

export const sideOf = (category: CashCategory): CashDirection =>
  (CASH_IN_CATEGORIES as readonly string[]).includes(category) ? "in" : "out";

/** Categories staff may choose by hand for a cashbox kind and direction. */
export const manualCategories = (kind: CashboxKind, direction: CashDirection): CashCategory[] => {
  const side: readonly CashCategory[] =
    direction === "in" ? CASH_IN_CATEGORIES : CASH_OUT_CATEGORIES;
  return side.filter((c) => {
    if (SYSTEM_CATEGORIES.includes(c)) return false;
    // Other services are sold at the front desk; restaurant sales come from the POS.
    if (kind === "restaurant" && c === "other_services") return false;
    return true;
  });
};

export const isManualCategory = (
  kind: CashboxKind,
  direction: CashDirection,
  category: CashCategory,
): boolean => manualCategories(kind, direction).includes(category);

/* ---------- totals ---------- */

export type EntryLike = {
  direction: CashDirection;
  category: CashCategory;
  amountPaisa: number;
};

/** +amount for money into the drawer, −amount for money out. */
export const signed = (e: Pick<EntryLike, "direction" | "amountPaisa">): number =>
  e.direction === "in" ? e.amountPaisa : -e.amountPaisa;

export type CategoryTotal = { category: CashCategory; amountPaisa: number };

export type SessionTotals = {
  floatPaisa: number;
  cashInPaisa: number;
  cashOutPaisa: number;
  /** float + in − out */
  expectedPaisa: number;
  cameFrom: CategoryTotal[];
  went: CategoryTotal[];
};

/**
 * Totals for one session. A reversal flips direction but keeps the category,
 * so "cash in" is the net of in-side categories and "cash out" the net of
 * out-side ones. Category lists drop zeroes and are sorted largest first.
 */
export const sessionTotals = (floatPaisa: number, entries: readonly EntryLike[]): SessionTotals => {
  const byCategory = new Map<CashCategory, number>();
  for (const e of entries) {
    byCategory.set(e.category, (byCategory.get(e.category) ?? 0) + signed(e));
  }
  const cameFrom: CategoryTotal[] = [];
  const went: CategoryTotal[] = [];
  for (const [category, net] of byCategory) {
    if (sideOf(category) === "in") {
      if (net !== 0) cameFrom.push({ category, amountPaisa: net });
    } else if (net !== 0) {
      went.push({ category, amountPaisa: -net });
    }
  }
  const sum = (xs: CategoryTotal[]) => xs.reduce((a, x) => a + x.amountPaisa, 0);
  const byAmount = (a: CategoryTotal, b: CategoryTotal) =>
    b.amountPaisa - a.amountPaisa || a.category.localeCompare(b.category);
  cameFrom.sort(byAmount);
  went.sort(byAmount);
  const cashInPaisa = sum(cameFrom);
  const cashOutPaisa = sum(went);
  return {
    floatPaisa,
    cashInPaisa,
    cashOutPaisa,
    expectedPaisa: floatPaisa + cashInPaisa - cashOutPaisa,
    cameFrom,
    went,
  };
};

/** Bar width for "where cash came from / went": share of the largest category, 0–100. */
export const barPercent = (amountPaisa: number, largestPaisa: number): number =>
  largestPaisa <= 0
    ? 0
    : Math.max(0, Math.min(100, Math.round((amountPaisa / largestPaisa) * 100)));

/* ---------- counting the drawer ---------- */

/** Bangladeshi notes and coins in Taka, largest first. */
export const DENOMINATIONS = [1000, 500, 200, 100, 50, 20, 10, 5, 2, 1] as const;
export type Denomination = (typeof DENOMINATIONS)[number];
/** Count per denomination, keyed by the Taka value as a string ("1000": 3). */
export type DenominationCount = Partial<Record<`${Denomination}`, number>>;

export class CountError extends Error {}

/** Validates a count and returns its total in paisa. */
export const countedPaisa = (count: DenominationCount): number => {
  let total = 0;
  for (const [key, n] of Object.entries(count)) {
    const value = Number(key);
    if (!(DENOMINATIONS as readonly number[]).includes(value))
      throw new CountError(`Unknown denomination ৳${key}`);
    if (n === undefined) continue;
    if (!Number.isSafeInteger(n) || n < 0)
      throw new CountError(`Count for ৳${key} must be a whole number of notes or coins`);
    total += value * 100 * n;
  }
  return total;
};

/** Keeps only the known denominations with a positive count. */
export const normaliseCount = (count: DenominationCount): DenominationCount => {
  const out: DenominationCount = {};
  for (const d of DENOMINATIONS) {
    const n = count[`${d}`];
    if (n) out[`${d}`] = n;
  }
  return out;
};

export type CloseCheck = {
  countedPaisa: number;
  expectedPaisa: number;
  /** counted − expected: positive = over, negative = short */
  variancePaisa: number;
  needsApproval: boolean;
};

/**
 * The close-day check. A variance whose size is over the property limit needs a
 * manager PIN and a note; a variance exactly at the limit does not.
 */
export const closeCheck = (
  count: DenominationCount,
  expectedPaisa: number,
  varianceLimitPaisa: number,
): CloseCheck => {
  const counted = countedPaisa(count);
  const variancePaisa = counted - expectedPaisa;
  return {
    countedPaisa: counted,
    expectedPaisa,
    variancePaisa,
    needsApproval: Math.abs(variancePaisa) > Math.max(0, varianceLimitPaisa),
  };
};

/** Approval PINs are 4 to 6 digits. */
export const isValidPin = (pin: string): boolean => /^[0-9]{4,6}$/.test(pin);

/** Category labels for both locales; the screens and receipts share them. */
export const CASH_CATEGORY_LABELS: Record<CashCategory, { en: string; bn: string }> = {
  room_payment: { en: "Room booking", bn: "রুম বুকিং" },
  other_services: { en: "Other services", bn: "অন্যান্য সেবা" },
  restaurant_sales: { en: "Restaurant sales", bn: "রেস্টুরেন্ট বিক্রি" },
  handover_in: { en: "Handover from outlet", bn: "আউটলেট থেকে হস্তান্তর" },
  float_top_up: { en: "Float top-up", bn: "ফ্লোট যোগ" },
  other_in: { en: "Other cash in", bn: "অন্যান্য জমা" },
  refund: { en: "Guest refund", bn: "অতিথিকে ফেরত" },
  petty_expense: { en: "Petty cash expense", bn: "ছোটখাটো খরচ" },
  supplier_payment: { en: "Supplier payment", bn: "সরবরাহকারীকে পরিশোধ" },
  staff_advance: { en: "Staff advance", bn: "কর্মীকে অগ্রিম" },
  owner_withdrawal: { en: "Owner withdrawal", bn: "মালিকের উত্তোলন" },
  bank_deposit: { en: "Bank deposit", bn: "ব্যাংকে জমা" },
  handover_out: { en: "Handover to front desk", bn: "ফ্রন্ট ডেস্কে হস্তান্তর" },
  other_out: { en: "Other cash out", bn: "অন্যান্য খরচ" },
};
