import { MAX_QTY_MILLI } from "../inventory";
import type { ExpensePayload, ReceiptRef, StockInLine, StockInPayload } from "./drafts";

/**
 * Reading a receipt photo. The model returns what is printed as strings
 * (amounts exactly as written, Bangla or Latin digits); everything here turns
 * them into integer paisa and milli-quantities without floating point, and
 * checks that the lines add up to the total.
 */

const BN = "০১২৩৪৫৬৭৮৯";
export const fromBanglaDigits = (s: string): string =>
  s.replace(/[০-৯]/g, (d) => String(BN.indexOf(d)));

/** "৳১,২৩৪.৫০", "Tk 1,234.50", "1234/-" → 123450. Null when it isn't a plain amount. */
export const amountToPaisa = (raw: string | number | null | undefined): number | null => {
  if (raw == null) return null;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw < 0) return null;
    return amountToPaisa(raw.toFixed(2));
  }
  const s = fromBanglaDigits(raw)
    .replace(/(৳|tk\.?|taka|bdt|টাকা)/gi, "")
    .replace(/\/-\s*$/, "")
    .replace(/[,\s]/g, "");
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(s)) return null;
  const [whole, frac = ""] = s.split(".");
  return Number(whole) * 100 + Number(frac.padEnd(2, "0"));
};

/** "2", "1.5", "২.২৫" → thousandths. */
export const qtyToMilli = (raw: string | number | null | undefined): number | null => {
  if (raw == null || raw === "") return null;
  const s = fromBanglaDigits(String(raw)).replace(/[,\s]/g, "");
  if (!/^\d{1,8}(\.\d{1,3})?$/.test(s)) return null;
  const [whole, frac = ""] = s.split(".");
  const milli = Number(whole) * 1000 + Number(frac.padEnd(3, "0"));
  return milli > 0 && milli <= MAX_QTY_MILLI ? milli : null;
};

/** What the model is asked to return (JSON schema in RECEIPT_SCHEMA). */
export type RawReceipt = {
  merchant?: string | null;
  date?: string | null;
  lines?: {
    description?: string | null;
    quantity?: string | null;
    unit?: string | null;
    unit_price?: string | null;
    amount?: string | null;
  }[];
  vat?: string | null;
  service_charge?: string | null;
  total?: string | null;
};

/** JSON schema for structured output; every value is a string as printed. */
export const RECEIPT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["merchant", "date", "lines", "vat", "service_charge", "total"],
  properties: {
    merchant: { type: ["string", "null"] },
    date: { type: ["string", "null"], description: "As YYYY-MM-DD if the date is readable" },
    lines: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["description", "quantity", "unit", "unit_price", "amount"],
        properties: {
          description: { type: ["string", "null"] },
          quantity: { type: ["string", "null"] },
          unit: { type: ["string", "null"] },
          unit_price: { type: ["string", "null"] },
          amount: { type: ["string", "null"] },
        },
      },
    },
    vat: { type: ["string", "null"] },
    service_charge: { type: ["string", "null"] },
    total: { type: ["string", "null"] },
  },
} as const;

export type ReceiptLine = {
  description: string;
  quantityMilli: number | null;
  unit: string | null;
  unitPricePaisa: number | null;
  amountPaisa: number | null;
};

export type ParsedReceipt = {
  merchant: string | null;
  date: string | null;
  lines: ReceiptLine[];
  extrasPaisa: number;
  totalPaisa: number | null;
  linesSumPaisa: number;
  /** Lines + VAT + service charge equal the printed total. */
  totalsMatch: boolean;
  problems: string[];
};

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const clean = (s: string | null | undefined, max: number) => {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  return t ? t.slice(0, max) : null;
};

export const parseReceipt = (raw: RawReceipt): ParsedReceipt => {
  const problems: string[] = [];
  const lines: ReceiptLine[] = (raw.lines ?? []).slice(0, 100).map((l) => {
    const quantityMilli = qtyToMilli(l.quantity);
    const unitPricePaisa = amountToPaisa(l.unit_price);
    let amountPaisa = amountToPaisa(l.amount);
    if (amountPaisa === null && quantityMilli !== null && unitPricePaisa !== null)
      amountPaisa = Math.round((quantityMilli * unitPricePaisa) / 1000);
    return {
      description: clean(l.description, 120) ?? "Item",
      quantityMilli,
      unit: clean(l.unit, 20),
      unitPricePaisa,
      amountPaisa,
    };
  });
  if (lines.some((l) => l.amountPaisa === null)) problems.push("line_amount_unreadable");
  const linesSumPaisa = lines.reduce((s, l) => s + (l.amountPaisa ?? 0), 0);
  const extrasPaisa = (amountToPaisa(raw.vat) ?? 0) + (amountToPaisa(raw.service_charge) ?? 0);
  const totalPaisa = amountToPaisa(raw.total);
  if (totalPaisa === null) problems.push("total_unreadable");
  const totalsMatch =
    totalPaisa !== null && lines.length > 0 && linesSumPaisa + extrasPaisa === totalPaisa;
  if (totalPaisa !== null && lines.length > 0 && !totalsMatch) problems.push("totals_mismatch");
  const date = raw.date && ISO.test(raw.date) ? raw.date : null;
  return {
    merchant: clean(raw.merchant, 120),
    date,
    lines,
    extrasPaisa,
    totalPaisa,
    linesSumPaisa,
    totalsMatch,
    problems,
  };
};

/** One expense for the printed total (or the lines' sum when no total is readable). */
export const receiptToExpense = (
  r: ParsedReceipt,
  opts: { receipt: ReceiptRef; today: string; supplierId?: string | null },
): ExpensePayload => {
  const amount = r.totalPaisa ?? (r.linesSumPaisa > 0 ? r.linesSumPaisa : 0);
  const what = r.lines
    .slice(0, 3)
    .map((l) => l.description)
    .join(", ");
  const description = [r.merchant, what].filter(Boolean).join(": ").slice(0, 200) || "Receipt";
  const dated = r.date && r.date <= opts.today ? r.date : opts.today;
  return {
    description,
    amountPaisa: amount,
    // A bill from an earlier day can't come out of today's drawer.
    paidFrom: dated === opts.today ? "cashbox" : "bank",
    expenseDate: dated,
    categoryId: null,
    supplierId: opts.supplierId ?? null,
    reference: null,
    receipt: opts.receipt,
  };
};

export type StockItemRef = { id: string; name: string; nameBn?: string | null };

const tokens = (s: string) =>
  fromBanglaDigits(s)
    .toLowerCase()
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter((t) => t.length > 1);

/** The stock item whose name shares the most words with the line; null when none is clear. */
export const matchStockItem = (
  description: string,
  items: readonly StockItemRef[],
): StockItemRef | null => {
  const want = new Set(tokens(description));
  if (want.size === 0) return null;
  let best: { item: StockItemRef; score: number } | null = null;
  let tie = false;
  for (const item of items) {
    const have = new Set([...tokens(item.name), ...tokens(item.nameBn ?? "")]);
    const shared = [...want].filter((t) => have.has(t)).length;
    if (shared === 0) continue;
    const score = shared / Math.max(have.size, 1);
    if (!best || score > best.score) {
      best = { item, score };
      tie = false;
    } else if (score === best.score) tie = true;
  }
  return best && !tie ? best.item : null;
};

/** Stock-in lines: quantity and unit cost per line, matched to stock items where clear. */
export const receiptToStockIn = (
  r: ParsedReceipt,
  opts: { receipt: ReceiptRef; items: readonly StockItemRef[]; supplierId?: string | null },
): StockInPayload => {
  const lines: StockInLine[] = r.lines.map((l) => {
    const qty = l.quantityMilli ?? 1000;
    const unitCost =
      l.unitPricePaisa ?? (l.amountPaisa !== null ? Math.round((l.amountPaisa * 1000) / qty) : 0);
    return {
      itemId: matchStockItem(l.description, opts.items)?.id ?? null,
      name: l.description,
      quantityMilli: qty,
      unitCostPaisa: unitCost,
    };
  });
  return {
    supplierId: opts.supplierId ?? null,
    note: r.merchant ? `Receipt from ${r.merchant}` : null,
    lines,
    receipt: opts.receipt,
  };
};
