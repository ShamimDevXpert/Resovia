/**
 * Restaurant & bar rules shared by the database layer, the API and the screens.
 *
 * An order (RB-0001) is dine-in, room service or takeaway. Staff orders open
 * straight away; QR orders from a table wait in "needs approval" until a waiter
 * accepts them. Items go to the kitchen or bar display (KDS) and move
 * queued → preparing → ready → served, one item at a time. Room service is
 * settled by posting the bill to the in-house guest's folio; everything else is
 * paid at the outlet, and cash goes into the outlet's cashbox.
 *
 * Money is integer paisa. Service charge is on the net (after discount); VAT is
 * on net + service charge, each rounded half away from zero (same as folios).
 */
import { roundBps, roundToUnit } from "../folio/math";

export const ORDER_TYPES = ["dine_in", "room_service", "takeaway"] as const;
export type OrderType = (typeof ORDER_TYPES)[number];

export const ORDER_STATUSES = ["needs_approval", "open", "settled", "void"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ORDER_SOURCES = ["staff", "qr"] as const;
export type OrderSource = (typeof ORDER_SOURCES)[number];

export const KDS_STATUSES = ["queued", "preparing", "ready", "served", "void"] as const;
export type KdsStatus = (typeof KDS_STATUSES)[number];

export const STATIONS = ["kitchen", "bar"] as const;
export type Station = (typeof STATIONS)[number];

export const TABLE_STATUSES = ["active", "closed"] as const;
export type TableStatus = (typeof TABLE_STATUSES)[number];

/** How an order is settled. `room` posts it to the guest's folio (room service only). */
export const SETTLE_METHODS = ["cash", "card", "bkash", "nagad", "bank", "room"] as const;
export type SettleMethod = (typeof SETTLE_METHODS)[number];

/** What the POS grid shows on a table. */
export const TABLE_STATES = [
  "free",
  "queued",
  "preparing",
  "served",
  "needs_approval",
  "closed",
] as const;
export type TableState = (typeof TABLE_STATES)[number];

type Label = { en: string; bn: string };

export const ORDER_TYPE_LABELS: Record<OrderType, Label> = {
  dine_in: { en: "Dine-in", bn: "ডাইন-ইন" },
  room_service: { en: "Room service", bn: "রুম সার্ভিস" },
  takeaway: { en: "Takeaway", bn: "টেকঅ্যাওয়ে" },
};

export const TABLE_STATE_LABELS: Record<TableState, Label> = {
  free: { en: "Free", bn: "খালি" },
  queued: { en: "Queued", bn: "অপেক্ষায়" },
  preparing: { en: "Preparing", bn: "তৈরি হচ্ছে" },
  served: { en: "Served", bn: "পরিবেশিত" },
  needs_approval: { en: "Needs approval", bn: "অনুমোদন দরকার" },
  closed: { en: "Closed", bn: "বন্ধ" },
};

export const KDS_STATUS_LABELS: Record<KdsStatus, Label> = {
  queued: { en: "Queued", bn: "অপেক্ষায়" },
  preparing: { en: "Preparing", bn: "তৈরি হচ্ছে" },
  ready: { en: "Ready", bn: "তৈরি" },
  served: { en: "Served", bn: "পরিবেশিত" },
  void: { en: "Void", bn: "বাতিল" },
};

export const ORDER_STATUS_LABELS: Record<OrderStatus, Label> = {
  needs_approval: { en: "Needs approval", bn: "অনুমোদন দরকার" },
  open: { en: "Open", bn: "চলমান" },
  settled: { en: "Paid", bn: "পরিশোধিত" },
  void: { en: "Void", bn: "বাতিল" },
};

export const SETTLE_METHOD_LABELS: Record<SettleMethod, Label> = {
  cash: { en: "Cash", bn: "নগদ" },
  card: { en: "Card", bn: "কার্ড" },
  bkash: { en: "bKash", bn: "বিকাশ" },
  nagad: { en: "Nagad", bn: "নগদ (মোবাইল)" },
  bank: { en: "Bank transfer", bn: "ব্যাংক ট্রান্সফার" },
  room: { en: "Charge to room", bn: "রুমের বিলে" },
};

export const STATION_LABELS: Record<Station, Label> = {
  kitchen: { en: "Kitchen", bn: "কিচেন" },
  bar: { en: "Bar", bn: "বার" },
};

/** RB-0001. Four digits, more once the count passes 9999. */
export const orderCode = (n: number): string => {
  if (!Number.isInteger(n) || n < 1) throw new Error("order number must be a positive integer");
  return `RB-${String(n).padStart(4, "0")}`;
};

/** A table's QR token: 24 url-safe characters from the given random bytes (18 bytes). */
export const QR_TOKEN_PATTERN = /^[A-Za-z0-9_-]{24}$/;

/* ---------- money ---------- */

export type ModifierPick = { id: string; name: string; priceDelta: number };

/** (unit price + modifier deltas) × quantity. A line never goes below zero. */
export const lineTotal = (
  unitPrice: number,
  quantity: number,
  modifiers: readonly Pick<ModifierPick, "priceDelta">[] = [],
): number => {
  if (!Number.isInteger(unitPrice) || unitPrice < 0) throw new Error("unit price must be paisa");
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99)
    throw new Error("quantity must be 1 to 99");
  const each = unitPrice + modifiers.reduce((s, m) => s + m.priceDelta, 0);
  return Math.max(0, each) * quantity;
};

export type TaxRatesBps = { serviceChargeBps: number; vatBps: number };

export type PosDiscountInput =
  | { kind: "percent"; bps: number }
  | { kind: "amount"; paisa: number }
  | null
  | undefined;

/** The discount in paisa for a subtotal, never more than the subtotal. */
export const resolveDiscount = (discount: PosDiscountInput, subtotal: number): number => {
  if (!discount) return 0;
  if (discount.kind === "percent") {
    if (!Number.isInteger(discount.bps) || discount.bps < 0 || discount.bps > 10_000)
      throw new Error("discount percent must be 0 to 100");
    return Math.min(subtotal, roundBps(subtotal, discount.bps));
  }
  if (!Number.isInteger(discount.paisa) || discount.paisa < 0)
    throw new Error("discount must be whole paisa");
  return Math.min(subtotal, discount.paisa);
};

export type OrderTotals = {
  subtotal: number;
  discount: number;
  /** subtotal - discount: what service charge and VAT are on. */
  net: number;
  serviceCharge: number;
  vat: number;
  /** net + serviceCharge + vat. */
  total: number;
};

/** Totals of the live (not void) lines. */
export const orderTotals = (
  lineTotals: readonly number[],
  discountPaisa: number,
  rates: TaxRatesBps,
): OrderTotals => {
  const subtotal = lineTotals.reduce((s, n) => s + n, 0);
  const discount = Math.min(Math.max(0, discountPaisa), subtotal);
  const net = subtotal - discount;
  const serviceCharge = roundBps(net, rates.serviceChargeBps);
  const vat = roundBps(net + serviceCharge, rates.vatBps);
  return { subtotal, discount, net, serviceCharge, vat, total: net + serviceCharge + vat };
};

/**
 * What the guest pays at the counter: the total rounded to the property's unit
 * (default ৳1). Room service is not rounded here; the folio rounds the whole bill.
 */
export const amountDue = (
  total: number,
  method: SettleMethod,
  roundingUnit: number,
): { rounding: number; due: number } => {
  if (method === "room") return { rounding: 0, due: total };
  const due = roundToUnit(total, roundingUnit);
  return { rounding: due - total, due };
};

/* ---------- waiter limits ---------- */

/** True when a discount is above the outlet's limit for staff without approval rights. */
export const discountNeedsApproval = (
  discountPaisa: number,
  subtotal: number,
  limitBps: number,
): boolean => {
  if (discountPaisa <= 0) return false;
  if (subtotal <= 0) return true;
  return BigInt(discountPaisa) * 10_000n > BigInt(subtotal) * BigInt(limitBps);
};

/**
 * True when voiding this item needs a manager: anything the kitchen has
 * already seen. Items of a QR order that was never accepted can be dropped.
 */
export const voidNeedsApproval = (item: { kdsStatus: KdsStatus; sentAt: unknown }): boolean =>
  item.kdsStatus !== "void" && item.sentAt != null;

/* ---------- kitchen display ---------- */

const BUMP: Partial<Record<KdsStatus, KdsStatus>> = {
  queued: "preparing",
  preparing: "ready",
  ready: "served",
};

/** The next KDS status, or null when the item cannot move on. */
export const nextKdsStatus = (status: KdsStatus): KdsStatus | null => BUMP[status] ?? null;

/** One step back, for a mistaken bump. */
export const previousKdsStatus = (status: KdsStatus): KdsStatus | null =>
  status === "preparing"
    ? "queued"
    : status === "ready"
      ? "preparing"
      : status === "served"
        ? "ready"
        : null;

type StateItem = { kdsStatus: KdsStatus };

/**
 * Kitchen progress of an order: needs approval while a QR order waits, served
 * when every live item is served, preparing as soon as the kitchen has started
 * anything, otherwise queued. `ready` counts items waiting at the pass.
 */
export const orderKitchenState = (
  order: { status: OrderStatus },
  items: readonly StateItem[],
): { state: Exclude<TableState, "free" | "closed">; readyCount: number } => {
  const live = items.filter((i) => i.kdsStatus !== "void");
  const readyCount = live.filter((i) => i.kdsStatus === "ready").length;
  if (order.status === "needs_approval") return { state: "needs_approval", readyCount };
  if (live.length > 0 && live.every((i) => i.kdsStatus === "served"))
    return { state: "served", readyCount };
  if (live.some((i) => i.kdsStatus !== "queued")) return { state: "preparing", readyCount };
  return { state: "queued", readyCount };
};

/** What the POS grid shows for a table and its open order (if any). */
export const tableState = (
  table: { status: TableStatus },
  order: { status: OrderStatus } | null,
  items: readonly StateItem[] = [],
): TableState => {
  if (table.status === "closed") return "closed";
  if (!order || order.status === "settled" || order.status === "void") return "free";
  return orderKitchenState(order, items).state;
};

/** Whole minutes since `from`. */
export const minutesSince = (from: Date | string, now: Date = new Date()): number =>
  Math.max(0, Math.floor((now.getTime() - new Date(from).getTime()) / 60_000));

export type KdsItem = {
  id: string;
  orderId: string;
  station: Station;
  kdsStatus: KdsStatus;
  sentAt: string | null;
};

export type KdsTicket<T extends KdsItem> = { orderId: string; sentAt: string; items: T[] };

/**
 * KDS columns: each column holds one ticket per order with that order's items
 * in that status, oldest first. Unsent, served and void items are left out.
 */
export const kdsColumns = <T extends KdsItem>(
  items: readonly T[],
  station: Station | "all" = "all",
): Record<"queued" | "preparing" | "ready", KdsTicket<T>[]> => {
  const columns = { queued: [], preparing: [], ready: [] } as Record<
    "queued" | "preparing" | "ready",
    KdsTicket<T>[]
  >;
  for (const status of ["queued", "preparing", "ready"] as const) {
    const byOrder = new Map<string, KdsTicket<T>>();
    for (const item of items) {
      if (item.kdsStatus !== status || !item.sentAt) continue;
      if (station !== "all" && item.station !== station) continue;
      const ticket = byOrder.get(item.orderId);
      if (ticket) {
        ticket.items.push(item);
        if (item.sentAt < ticket.sentAt) ticket.sentAt = item.sentAt;
      } else {
        byOrder.set(item.orderId, { orderId: item.orderId, sentAt: item.sentAt, items: [item] });
      }
    }
    columns[status] = [...byOrder.values()].sort((a, b) => a.sentAt.localeCompare(b.sentAt));
  }
  return columns;
};

/** Order types a property can offer: room service needs the hotel modules. */
export const orderTypesFor = (hasRooms: boolean): readonly OrderType[] =>
  hasRooms ? ORDER_TYPES : ORDER_TYPES.filter((t) => t !== "room_service");
