import type { getFolio, getInvoice, getReceipt, listDue, listPayments } from "@resovia/db";

/** Response shapes, taken from the repository functions (types only). */
export type Folio = Awaited<ReturnType<typeof getFolio>> & {
  lateCheckOut: { late: boolean; fee: number };
  cashboxOpen: boolean;
  canOverride: boolean;
  canRefund: boolean;
};
export type FolioLineRow = Folio["lines"][number];
export type FolioPaymentRow = Folio["payments"][number];
export type Invoice = Awaited<ReturnType<typeof getInvoice>>;
export type Receipt = Awaited<ReturnType<typeof getReceipt>>;
export type PaymentList = Awaited<ReturnType<typeof listPayments>>;
export type DueList = { rows: Awaited<ReturnType<typeof listDue>> };

export type DeskRoom = {
  id: string;
  roomTypeId: string;
  number: string;
  floor: number | null;
  features: string[];
  status: "vacant_clean" | "vacant_dirty" | "occupied" | "out_of_order";
  isActive: boolean;
};

export const DESK_METHODS = ["cash", "card", "bkash", "nagad", "bank"] as const;
export type DeskMethod = (typeof DESK_METHODS)[number];
export const ID_KINDS = ["nid", "passport", "visa", "driving_licence", "other"] as const;

/** "15%" from basis points. */
export const pct = (bps: number) =>
  `${(bps / 100).toLocaleString("en", { maximumFractionDigits: 2 })}%`;
