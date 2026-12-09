/**
 * Expenses: what the property spends, by category, paid from a cashbox
 * (posted to the drawer as cash out) or from the bank. Money is integer paisa.
 * An expense is never edited: a mistake is voided (cash goes back into the
 * drawer the same day) and entered again.
 */

export type Label = { en: string; bn: string };

export const PAID_FROM = ["cashbox", "bank"] as const;
export type PaidFrom = (typeof PAID_FROM)[number];

export const EXPENSE_STATUSES = ["posted", "void"] as const;
export type ExpenseStatus = (typeof EXPENSE_STATUSES)[number];

/** Categories every property starts with. Codes are stable; names can be edited. */
export const DEFAULT_EXPENSE_CATEGORIES: readonly { code: string; name: Label }[] = [
  { code: "purchases", name: { en: "Purchases & stock", bn: "ক্রয় ও মজুদ" } },
  { code: "food", name: { en: "Food & kitchen", bn: "খাবার ও কিচেন" } },
  { code: "supplies", name: { en: "Supplies & housekeeping", bn: "সরঞ্জাম ও হাউসকিপিং" } },
  { code: "utilities", name: { en: "Electricity, gas & water", bn: "বিদ্যুৎ, গ্যাস ও পানি" } },
  { code: "salaries", name: { en: "Salaries & wages", bn: "বেতন ও মজুরি" } },
  { code: "maintenance", name: { en: "Repairs & maintenance", bn: "মেরামত ও রক্ষণাবেক্ষণ" } },
  { code: "rent", name: { en: "Rent", bn: "ভাড়া" } },
  { code: "marketing", name: { en: "Marketing & commission", bn: "মার্কেটিং ও কমিশন" } },
  { code: "transport", name: { en: "Transport & fuel", bn: "যাতায়াত ও জ্বালানি" } },
  { code: "fees", name: { en: "Bank & mobile money fees", bn: "ব্যাংক ও মোবাইল ব্যাংকিং চার্জ" } },
  { code: "taxes", name: { en: "Taxes & licences", bn: "কর ও লাইসেন্স" } },
  { code: "other", name: { en: "Other", bn: "অন্যান্য" } },
];

/** The category a supplier payment for a purchase order is filed under. */
export const PURCHASES_CATEGORY_CODE = "purchases";

/** Cashbox category for an expense paid from a drawer. */
export const cashCategoryForExpense = (e: {
  purchaseOrderId?: string | null;
}): "supplier_payment" | "petty_expense" =>
  e.purchaseOrderId ? "supplier_payment" : "petty_expense";

/** Receipt photos: images or a PDF, at most 10 MB, kept in private storage. */
export const RECEIPT_CONTENT_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
] as const;
export type ReceiptContentType = (typeof RECEIPT_CONTENT_TYPES)[number];
export const RECEIPT_MAX_BYTES = 10 * 1024 * 1024;

/** Storage keys are namespaced by tenant and property; anything else is refused. */
export const receiptKeyPrefix = (tenantId: string, propertyId: string) =>
  `tenants/${tenantId}/properties/${propertyId}/receipts/`;

export const isReceiptKeyFor = (key: string, tenantId: string, propertyId: string) =>
  key.startsWith(receiptKeyPrefix(tenantId, propertyId)) &&
  /^[A-Za-z0-9/_-]+$/.test(key) &&
  !key.includes("..");

/** EX-0001, EX-0002 … */
export const expenseCode = (n: number) => `EX-${String(n).padStart(4, "0")}`;

/** Only a cashbox expense from a day that is still open can be voided back into the drawer. */
export const voidRefusal = (e: {
  status: ExpenseStatus;
  paidFrom: PaidFrom;
  sessionOpen: boolean | null;
}): null | "already_void" | "session_closed" => {
  if (e.status === "void") return "already_void";
  if (e.paidFrom === "cashbox" && !e.sessionOpen) return "session_closed";
  return null;
};
