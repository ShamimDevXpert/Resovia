/**
 * Inventory rules shared by the database layer, the API and the screens.
 * Quantities are integer thousandths of a unit ("milli": 1.5 kg = 1500) so
 * grams, millilitres and loose items all stay exact. Money is integer paisa.
 * Stock moves are append-only: a mistake is corrected by a reversal move.
 */

export type Label = { en: string; bn: string };

export const STOCK_UNITS = [
  "pcs",
  "kg",
  "g",
  "litre",
  "ml",
  "pack",
  "box",
  "bottle",
  "dozen",
] as const;
export type StockUnit = (typeof STOCK_UNITS)[number];

export const UNIT_LABELS: Record<StockUnit, Label> = {
  pcs: { en: "pcs", bn: "পিস" },
  kg: { en: "kg", bn: "কেজি" },
  g: { en: "g", bn: "গ্রাম" },
  litre: { en: "litre", bn: "লিটার" },
  ml: { en: "ml", bn: "মিলি" },
  pack: { en: "pack", bn: "প্যাকেট" },
  box: { en: "box", bn: "বাক্স" },
  bottle: { en: "bottle", bn: "বোতল" },
  dozen: { en: "dozen", bn: "ডজন" },
};

/** Where issued stock goes. */
export const DEPARTMENTS = [
  "kitchen",
  "bar",
  "housekeeping",
  "maintenance",
  "front_office",
  "other",
] as const;
export type Department = (typeof DEPARTMENTS)[number];

export const DEPARTMENT_LABELS: Record<Department, Label> = {
  kitchen: { en: "Kitchen", bn: "কিচেন" },
  bar: { en: "Bar", bn: "বার" },
  housekeeping: { en: "Housekeeping", bn: "হাউসকিপিং" },
  maintenance: { en: "Maintenance", bn: "রক্ষণাবেক্ষণ" },
  front_office: { en: "Front office", bn: "ফ্রন্ট অফিস" },
  other: { en: "Other", bn: "অন্যান্য" },
};

/**
 * opening: first count when an item is created; purchase: received against a
 * purchase order (or bought directly); issue: out to a department; adjustment:
 * a stock count, waste or breakage, in either direction.
 */
export const MOVE_KINDS = ["opening", "purchase", "issue", "adjustment"] as const;
export type MoveKind = (typeof MOVE_KINDS)[number];

export const MOVE_KIND_LABELS: Record<MoveKind, Label> = {
  opening: { en: "Opening stock", bn: "প্রারম্ভিক মজুদ" },
  purchase: { en: "Received", bn: "গ্রহণ" },
  issue: { en: "Issued", bn: "ইস্যু" },
  adjustment: { en: "Adjustment", bn: "সমন্বয়" },
};

export const ADJUST_REASONS = ["count", "waste", "breakage", "expired", "other"] as const;
export type AdjustReason = (typeof ADJUST_REASONS)[number];

export const ADJUST_REASON_LABELS: Record<AdjustReason, Label> = {
  count: { en: "Stock count", bn: "মজুদ গণনা" },
  waste: { en: "Waste", bn: "নষ্ট" },
  breakage: { en: "Breakage", bn: "ভাঙা" },
  expired: { en: "Expired", bn: "মেয়াদোত্তীর্ণ" },
  other: { en: "Other", bn: "অন্যান্য" },
};

export const MILLI = 1000;
/** Largest quantity one move may carry: 10 million units. */
export const MAX_QTY_MILLI = 10_000_000 * MILLI;

/**
 * "1.5" → 1500, "2" → 2000, "0.125" → 125. At most three decimals.
 * Throws on anything else so a typo never becomes a wrong stock level.
 */
export const parseQty = (input: string | number): number => {
  const s = String(input).replace(/[,\s]/g, "");
  const m = /^(-?)(\d+)(?:\.(\d{1,3}))?$/.exec(s);
  if (!m) throw new Error(`Invalid quantity: ${input}`);
  const value = Number(m[2]) * MILLI + Number((m[3] ?? "").padEnd(3, "0"));
  return m[1] ? -value : value;
};

/** 1500 → "1.5", 2000 → "2", 125 → "0.125". */
export const formatQty = (milli: number): string => {
  const neg = milli < 0;
  const abs = Math.abs(milli);
  const whole = Math.floor(abs / MILLI);
  const frac = String(abs % MILLI)
    .padStart(3, "0")
    .replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole}${frac ? `.${frac}` : ""}`;
};

/** Value of a quantity at a unit cost, rounded to the paisa: 1.5 kg × ৳120 = ৳180. */
export const moveValue = (qtyMilli: number, unitCostPaisa: number): number =>
  Math.round((qtyMilli * unitCostPaisa) / MILLI);

/**
 * Weighted average cost after stock comes in. Stock going out keeps the
 * average. With nothing (or less than nothing) on hand, the new cost wins.
 */
export const averageCostAfterReceipt = (input: {
  onHandMilli: number;
  avgCostPaisa: number;
  inMilli: number;
  unitCostPaisa: number;
}): number => {
  const { onHandMilli, avgCostPaisa, inMilli, unitCostPaisa } = input;
  if (inMilli <= 0) return avgCostPaisa;
  if (onHandMilli <= 0) return unitCostPaisa;
  const total = onHandMilli * avgCostPaisa + inMilli * unitCostPaisa;
  return Math.round(total / (onHandMilli + inMilli));
};

export type StockLevel = "out" | "low" | "ok";

/** Out at zero; low at or under the reorder level (when one is set). */
export const stockLevel = (onHandMilli: number, reorderLevelMilli: number | null): StockLevel => {
  if (onHandMilli <= 0) return "out";
  if (reorderLevelMilli !== null && reorderLevelMilli > 0 && onHandMilli <= reorderLevelMilli)
    return "low";
  return "ok";
};

/** Suggested quantity to order back up to twice the reorder level. */
export const suggestedOrderMilli = (onHandMilli: number, reorderLevelMilli: number | null) =>
  reorderLevelMilli && reorderLevelMilli > 0
    ? Math.max(0, reorderLevelMilli * 2 - Math.max(0, onHandMilli))
    : 0;

/** Sign of a move's quantity: issues go out, opening and purchases come in. */
export const signedQty = (kind: MoveKind, qtyMilli: number): number => {
  if (kind === "issue") return -Math.abs(qtyMilli);
  if (kind === "adjustment") return qtyMilli;
  return Math.abs(qtyMilli);
};

/* ---------- purchase orders ---------- */

export const PO_STATUSES = [
  "draft",
  "ordered",
  "partially_received",
  "received",
  "cancelled",
] as const;
export type PoStatus = (typeof PO_STATUSES)[number];

export const PO_STATUS_LABELS: Record<PoStatus, Label> = {
  draft: { en: "Draft", bn: "খসড়া" },
  ordered: { en: "Ordered", bn: "অর্ডার করা" },
  partially_received: { en: "Part received", bn: "আংশিক গ্রহণ" },
  received: { en: "Received", bn: "গ্রহণ সম্পন্ন" },
  cancelled: { en: "Cancelled", bn: "বাতিল" },
};

export type PoLineLike = { quantityMilli: number; receivedMilli: number; unitCostPaisa: number };

export const poLineTotal = (l: Pick<PoLineLike, "quantityMilli" | "unitCostPaisa">) =>
  moveValue(l.quantityMilli, l.unitCostPaisa);

export const poTotal = (lines: readonly Pick<PoLineLike, "quantityMilli" | "unitCostPaisa">[]) =>
  lines.reduce((s, l) => s + poLineTotal(l), 0);

/** Value of what has actually arrived: this is what the supplier is owed. */
export const poReceivedValue = (lines: readonly PoLineLike[]) =>
  lines.reduce((s, l) => s + moveValue(l.receivedMilli, l.unitCostPaisa), 0);

/** Status after a receipt: received when every line is complete. */
export const poStatusAfterReceipt = (lines: readonly PoLineLike[]): PoStatus => {
  if (lines.length === 0) return "ordered";
  if (lines.every((l) => l.receivedMilli >= l.quantityMilli)) return "received";
  if (lines.some((l) => l.receivedMilli > 0)) return "partially_received";
  return "ordered";
};

/** What may still be received on a line. */
export const outstandingMilli = (l: PoLineLike) => Math.max(0, l.quantityMilli - l.receivedMilli);

export type PayState = "unpaid" | "partly_paid" | "paid";
export const payState = (owedPaisa: number, paidPaisa: number): PayState => {
  if (paidPaisa <= 0) return "unpaid";
  return paidPaisa >= owedPaisa ? "paid" : "partly_paid";
};

/** PO-0001, PO-0002 … */
export const poCode = (n: number) => `PO-${String(n).padStart(4, "0")}`;

export const isStockUnit = (v: string): v is StockUnit =>
  (STOCK_UNITS as readonly string[]).includes(v);
export const isDepartment = (v: string): v is Department =>
  (DEPARTMENTS as readonly string[]).includes(v);
