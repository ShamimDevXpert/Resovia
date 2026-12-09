import {
  amountDue,
  discountNeedsApproval,
  lineTotal,
  nextKdsStatus,
  orderCode,
  orderTotals,
  previousKdsStatus,
  resolveDiscount,
  voidNeedsApproval,
  type KdsStatus,
  type ModifierPick,
  type OrderType,
  type SettleMethod,
} from "@resovia/core/restaurant";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Tx } from "../client";
import { appendEvent } from "../bookings/context";
import { pgError } from "../cashbox/errors";
import { postCashboxEntry, requireOpenCashboxSession } from "../cashbox/seam";
import { setupCashboxes } from "../cashbox/writes";
import { ensureFolio } from "../folios/context";
import { bookingRooms, bookings, guests } from "../schema/bookings";
import { cashboxes } from "../schema/cashbox";
import { folioLines } from "../schema/folios";
import {
  menuItems,
  modifiers,
  posOrderItems,
  posOrders,
  restaurantTables,
} from "../schema/restaurant";
import { properties } from "../schema/tenancy";
import {
  checkVersion,
  effectiveRates,
  loadOutlet,
  nextOrderNumber,
  orderEvent,
  type PosActor,
} from "./context";
import { RestaurantError } from "./errors";

export type ItemRequest = {
  menuItemId: string;
  quantity: number;
  modifierIds?: string[];
  note?: string | null;
};

type Order = typeof posOrders.$inferSelect;
type OrderItem = typeof posOrderItems.$inferSelect;

const MAX_ITEMS_PER_SEND = 50;

/** Prices and snapshots requested items from the outlet's menu. */
const resolveItems = async (tx: Tx, outletId: string, requests: ItemRequest[]) => {
  if (requests.length === 0) throw new RestaurantError("invalid_request", "Add at least one item.");
  if (requests.length > MAX_ITEMS_PER_SEND)
    throw new RestaurantError("invalid_request", `At most ${MAX_ITEMS_PER_SEND} lines at once.`);
  const ids = [...new Set(requests.map((r) => r.menuItemId))];
  const rows = await tx
    .select()
    .from(menuItems)
    .where(and(inArray(menuItems.id, ids), eq(menuItems.outletId, outletId)));
  const byId = new Map(rows.map((r) => [r.id, r]));
  const unavailable = ids.filter((id) => {
    const row = byId.get(id);
    return !row || !row.isActive || !row.isAvailable;
  });
  if (unavailable.length > 0) {
    throw new RestaurantError("item_unavailable", "Some items are not available right now.", {
      menuItemIds: unavailable,
      names: unavailable.map((id) => byId.get(id)?.name).filter(Boolean),
    });
  }
  const mods = await tx.select().from(modifiers).where(inArray(modifiers.menuItemId, ids));
  return requests.map((r) => {
    const item = byId.get(r.menuItemId)!;
    const picks: ModifierPick[] = [...new Set(r.modifierIds ?? [])].map((id) => {
      const m = mods.find((x) => x.id === id && x.menuItemId === item.id);
      if (!m)
        throw new RestaurantError(
          "invalid_request",
          `That add-on is not offered with ${item.name}.`,
        );
      return { id: m.id, name: m.name, priceDelta: m.priceDeltaPaisa };
    });
    let total: number;
    try {
      total = lineTotal(item.pricePaisa, r.quantity, picks);
    } catch (err) {
      throw new RestaurantError("invalid_request", (err as Error).message);
    }
    return {
      menuItemId: item.id,
      name: item.name,
      nameBn: item.nameBn,
      station: item.station,
      unitPricePaisa: item.pricePaisa,
      quantity: r.quantity,
      modifiers: picks,
      lineTotalPaisa: total,
      note: r.note?.trim() || null,
    };
  });
};

const insertItems = async (
  tx: Tx,
  actor: PosActor,
  order: Order,
  resolved: Awaited<ReturnType<typeof resolveItems>>,
  awaiting: boolean,
) => {
  const now = new Date();
  await tx.insert(posOrderItems).values(
    resolved.map((r) => ({
      ...r,
      tenantId: actor.tenantId,
      propertyId: order.propertyId,
      orderId: order.id,
      awaitingApproval: awaiting,
      sentAt: awaiting ? null : now,
      createdBy: actor.userId,
    })),
  );
};

type DiscountPatch = Pick<
  Order,
  "discountPaisa" | "discountBps" | "discountReason" | "discountApprovedBy"
>;

/**
 * Recomputes the order's totals from its live items (with a new discount when
 * given, in the same write so the totals CHECK always holds) and bumps its version.
 */
export const recalcOrder = async (
  tx: Tx,
  orderId: string,
  discountPatch?: DiscountPatch,
): Promise<Order> => {
  const [order] = await tx.select().from(posOrders).where(eq(posOrders.id, orderId)).for("update");
  if (!order) throw new RestaurantError("not_found", "Order not found.");
  const items = await tx.select().from(posOrderItems).where(eq(posOrderItems.orderId, orderId));
  const lines = items
    .filter((i) => i.kdsStatus !== "void" && !i.awaitingApproval)
    .map((i) => i.lineTotalPaisa);
  const subtotal = lines.reduce((s, n) => s + n, 0);
  const d = discountPatch ?? order;
  const discount =
    d.discountBps != null
      ? resolveDiscount({ kind: "percent", bps: d.discountBps }, subtotal)
      : Math.min(d.discountPaisa, subtotal);
  const totals = orderTotals(lines, discount, {
    serviceChargeBps: order.serviceChargeBps,
    vatBps: order.vatBps,
  });
  const [after] = await tx
    .update(posOrders)
    .set({
      ...(discountPatch && {
        discountBps: discountPatch.discountBps,
        discountReason: discountPatch.discountReason,
        discountApprovedBy: discountPatch.discountApprovedBy,
      }),
      subtotalPaisa: totals.subtotal,
      discountPaisa: totals.discount,
      serviceChargePaisa: totals.serviceCharge,
      vatPaisa: totals.vat,
      totalPaisa: totals.total,
      version: sql`${posOrders.version} + 1`,
      updatedAt: sql`now()`,
    })
    .where(eq(posOrders.id, orderId))
    .returning();
  return after!;
};

const loadOrder = async (tx: Tx, propertyId: string, orderId: string) => {
  const [order] = await tx
    .select()
    .from(posOrders)
    .where(and(eq(posOrders.id, orderId), eq(posOrders.propertyId, propertyId)))
    .for("update");
  if (!order) throw new RestaurantError("not_found", "Order not found.");
  return order;
};

const isLive = (o: Order) => o.status === "open" || o.status === "needs_approval";

const requireLive = (o: Order) => {
  if (!isLive(o))
    throw new RestaurantError(
      "transition_refused",
      o.status === "settled" ? "This order is already paid." : "This order was voided.",
    );
};

const needApproval = (actor: PosActor, approvedBy: string | null | undefined, why: string) => {
  if (actor.canApprove || approvedBy) return;
  throw new RestaurantError("approval_required", why);
};

/** A guest who is checked in at the property and staying in `roomId`. */
const inHouseStay = async (tx: Tx, propertyId: string, bookingId: string, roomId: string) => {
  const [row] = await tx
    .select({ status: bookings.status, guestName: guests.fullName })
    .from(bookings)
    .innerJoin(guests, eq(guests.id, bookings.guestId))
    .innerJoin(
      bookingRooms,
      and(eq(bookingRooms.bookingId, bookings.id), eq(bookingRooms.roomId, roomId)),
    )
    .where(and(eq(bookings.id, bookingId), eq(bookings.propertyId, propertyId)))
    .limit(1);
  if (!row || row.status !== "checked_in")
    throw new RestaurantError("not_in_house", "That guest is not checked in to that room.");
  return row;
};

export type NewOrderInput = {
  propertyId: string;
  outletId: string;
  type: OrderType;
  tableId?: string | null;
  bookingId?: string | null;
  roomId?: string | null;
  guestName?: string | null;
  covers?: number | null;
  note?: string | null;
  items: ItemRequest[];
  source?: "staff" | "qr";
};

/**
 * Opens an order and sends its items to the kitchen (staff), or holds them
 * for a waiter to accept (QR). A table has one live order at a time.
 */
export const createOrder = async (tx: Tx, actor: PosActor, input: NewOrderInput) => {
  const { outlet, property } = await loadOutlet(tx, input.propertyId, input.outletId);
  if (!outlet.isActive) throw new RestaurantError("invalid_request", "This outlet is closed.");
  const source = input.source ?? "staff";
  let guestName = input.guestName?.trim() || null;

  if (input.type === "dine_in") {
    if (!input.tableId) throw new RestaurantError("invalid_request", "Choose a table.");
    const [table] = await tx
      .select()
      .from(restaurantTables)
      .where(and(eq(restaurantTables.id, input.tableId), eq(restaurantTables.outletId, outlet.id)));
    if (!table) throw new RestaurantError("not_found", "Table not found.");
    if (table.status === "closed")
      throw new RestaurantError("table_closed", "This table is closed.");
  } else if (input.type === "room_service") {
    if (!input.bookingId || !input.roomId)
      throw new RestaurantError("invalid_request", "Choose the guest's room.");
    const stay = await inHouseStay(tx, input.propertyId, input.bookingId, input.roomId);
    guestName ??= stay.guestName;
  }
  if (source === "qr" && input.type !== "dine_in")
    throw new RestaurantError("invalid_request", "QR orders are for tables.");

  const busy = async () => {
    const [live] = await tx
      .select({ id: posOrders.id, code: posOrders.code })
      .from(posOrders)
      .where(
        and(
          eq(posOrders.tableId, input.tableId!),
          inArray(posOrders.status, ["open", "needs_approval"]),
        ),
      );
    return live
      ? new RestaurantError("table_busy", "This table already has an open order.", {
          orderId: live.id,
          code: live.code,
        })
      : null;
  };
  if (input.type === "dine_in") {
    const refused = await busy();
    if (refused) throw refused;
  }

  const resolved = await resolveItems(tx, outlet.id, input.items);
  const number = await nextOrderNumber(tx, actor.tenantId, input.propertyId);
  const rates = effectiveRates(outlet, property);
  let order: Order;
  try {
    // Savepoint: a lost race on the table leaves the outer transaction usable.
    [order] = (await tx.transaction((sp) =>
      sp
        .insert(posOrders)
        .values({
          tenantId: actor.tenantId,
          propertyId: input.propertyId,
          outletId: outlet.id,
          code: orderCode(number),
          type: input.type,
          source,
          status: source === "qr" ? "needs_approval" : "open",
          tableId: input.type === "dine_in" ? input.tableId! : null,
          bookingId: input.type === "room_service" ? input.bookingId! : null,
          roomId: input.type === "room_service" ? input.roomId! : null,
          guestName,
          covers: input.covers ?? null,
          note: input.note?.trim() || null,
          serviceChargeBps: rates.serviceChargeBps,
          vatBps: rates.vatBps,
          openedBy: actor.userId,
        })
        .returning(),
    )) as [Order];
  } catch (err) {
    if (pgError(err)?.constraint === "pos_orders_one_live_per_table_uq") {
      throw (
        (await busy()) ?? new RestaurantError("table_busy", "This table already has an open order.")
      );
    }
    throw err;
  }
  await insertItems(tx, actor, order, resolved, source === "qr");
  const after = await recalcOrder(tx, order.id);
  await orderEvent(tx, actor, after);
  return after;
};

/**
 * Adds items to a live order. Staff items go to the kitchen at once; items a
 * guest adds by QR wait for a waiter to accept them.
 */
export const addOrderItems = async (
  tx: Tx,
  actor: PosActor,
  input: { propertyId: string; orderId: string; items: ItemRequest[]; source?: "staff" | "qr" },
) => {
  const order = await loadOrder(tx, input.propertyId, input.orderId);
  requireLive(order);
  const qr = input.source === "qr";
  if (!qr && order.status === "needs_approval")
    throw new RestaurantError(
      "awaiting_approval",
      "Accept or reject the guest's QR order before adding to it.",
    );
  const resolved = await resolveItems(tx, order.outletId, input.items);
  await insertItems(tx, actor, order, resolved, qr);
  const after = await recalcOrder(tx, order.id);
  await orderEvent(tx, actor, after);
  return after;
};

/** A waiter accepts what a guest ordered by QR: the items go to the kitchen. */
export const acceptOrder = async (
  tx: Tx,
  actor: PosActor,
  input: { propertyId: string; orderId: string },
) => {
  const order = await loadOrder(tx, input.propertyId, input.orderId);
  requireLive(order);
  const waiting = await tx
    .update(posOrderItems)
    .set({
      awaitingApproval: false,
      sentAt: sql`now()`,
      version: sql`${posOrderItems.version} + 1`,
      updatedAt: sql`now()`,
    })
    .where(and(eq(posOrderItems.orderId, order.id), eq(posOrderItems.awaitingApproval, true)))
    .returning({ id: posOrderItems.id });
  if (waiting.length === 0 && order.status !== "needs_approval")
    throw new RestaurantError("transition_refused", "Nothing is waiting for approval.");
  if (order.status === "needs_approval") {
    await tx
      .update(posOrders)
      .set({ status: "open", acceptedAt: sql`now()`, acceptedBy: actor.userId })
      .where(eq(posOrders.id, order.id));
  }
  const after = await recalcOrder(tx, order.id);
  await orderEvent(tx, actor, after);
  return { order: after, accepted: waiting.length };
};

/** A waiter turns down what a guest ordered by QR. A QR-only order is voided. */
export const rejectPendingItems = async (
  tx: Tx,
  actor: PosActor,
  input: { propertyId: string; orderId: string; reason?: string | null },
) => {
  const order = await loadOrder(tx, input.propertyId, input.orderId);
  requireLive(order);
  const reason = input.reason?.trim() || "Not accepted";
  const rejected = await tx
    .update(posOrderItems)
    .set({
      awaitingApproval: false,
      kdsStatus: "void",
      voidedAt: sql`now()`,
      voidedBy: actor.userId,
      voidReason: reason,
      version: sql`${posOrderItems.version} + 1`,
      updatedAt: sql`now()`,
    })
    .where(and(eq(posOrderItems.orderId, order.id), eq(posOrderItems.awaitingApproval, true)))
    .returning({ id: posOrderItems.id });
  if (rejected.length === 0)
    throw new RestaurantError("transition_refused", "Nothing is waiting for approval.");
  if (order.status === "needs_approval") {
    const [after] = await tx
      .update(posOrders)
      .set({
        status: "void",
        voidedAt: sql`now()`,
        voidedBy: actor.userId,
        voidReason: reason,
        version: sql`${posOrders.version} + 1`,
        updatedAt: sql`now()`,
      })
      .where(eq(posOrders.id, order.id))
      .returning();
    await orderEvent(tx, actor, after!);
    return after!;
  }
  const after = await recalcOrder(tx, order.id);
  await orderEvent(tx, actor, after);
  return after;
};

const STAMP: Partial<Record<KdsStatus, "startedAt" | "readyAt" | "servedAt">> = {
  preparing: "startedAt",
  ready: "readyAt",
  served: "servedAt",
};

const loadItem = async (tx: Tx, propertyId: string, itemId: string) => {
  const [row] = await tx
    .select({ item: posOrderItems, order: posOrders })
    .from(posOrderItems)
    .innerJoin(posOrders, eq(posOrders.id, posOrderItems.orderId))
    .where(and(eq(posOrderItems.id, itemId), eq(posOrderItems.propertyId, propertyId)))
    .for("update", { of: posOrderItems });
  if (!row) throw new RestaurantError("not_found", "Item not found.");
  return row;
};

const touchOrder = async (tx: Tx, actor: PosActor, orderId: string) => {
  const [after] = await tx
    .update(posOrders)
    .set({ version: sql`${posOrders.version} + 1`, updatedAt: sql`now()` })
    .where(eq(posOrders.id, orderId))
    .returning();
  await orderEvent(tx, actor, after!);
  return after!;
};

/**
 * Moves one item along the kitchen display (queued → preparing → ready →
 * served), or one step back for a mistaken tap.
 */
export const bumpItem = async (
  tx: Tx,
  actor: PosActor,
  input: {
    propertyId: string;
    itemId: string;
    direction?: "next" | "back";
    expectedVersion?: number;
  },
) => {
  const { item, order } = await loadItem(tx, input.propertyId, input.itemId);
  checkVersion(item, input.expectedVersion);
  if (order.status !== "open" || item.awaitingApproval || !item.sentAt)
    throw new RestaurantError("transition_refused", "This item is not in the kitchen.");
  const to =
    input.direction === "back" ? previousKdsStatus(item.kdsStatus) : nextKdsStatus(item.kdsStatus);
  if (!to) throw new RestaurantError("transition_refused", "This item cannot move that way.");
  const forward = input.direction !== "back";
  const stamps: Partial<Record<"startedAt" | "readyAt" | "servedAt", Date | null>> = {};
  if (forward && STAMP[to]) stamps[STAMP[to]!] = new Date();
  if (!forward && STAMP[item.kdsStatus]) stamps[STAMP[item.kdsStatus]!] = null;
  const [after] = await tx
    .update(posOrderItems)
    .set({
      kdsStatus: to,
      ...stamps,
      version: sql`${posOrderItems.version} + 1`,
      updatedAt: sql`now()`,
    })
    .where(eq(posOrderItems.id, item.id))
    .returning();
  await touchOrder(tx, actor, order.id);
  return { before: item, after: after! };
};

/** Marks every item waiting at the pass as served. */
export const serveReadyItems = async (
  tx: Tx,
  actor: PosActor,
  input: { propertyId: string; orderId: string },
) => {
  const order = await loadOrder(tx, input.propertyId, input.orderId);
  if (order.status !== "open")
    throw new RestaurantError("transition_refused", "This order is not open.");
  const served = await tx
    .update(posOrderItems)
    .set({
      kdsStatus: "served",
      servedAt: sql`now()`,
      version: sql`${posOrderItems.version} + 1`,
      updatedAt: sql`now()`,
    })
    .where(and(eq(posOrderItems.orderId, order.id), eq(posOrderItems.kdsStatus, "ready")))
    .returning({ id: posOrderItems.id });
  const after = await touchOrder(tx, actor, order.id);
  return { order: after, served: served.length };
};

/**
 * Voids one item. Anything the kitchen has seen needs a manager: either the
 * actor can approve, or the API has checked a manager's PIN (`approvedBy`).
 */
export const voidItem = async (
  tx: Tx,
  actor: PosActor,
  input: { propertyId: string; itemId: string; reason: string; approvedBy?: string | null },
) => {
  const { item, order } = await loadItem(tx, input.propertyId, input.itemId);
  requireLive(order);
  if (item.kdsStatus === "void")
    throw new RestaurantError("transition_refused", "This item is already void.");
  const reason = input.reason.trim();
  if (!reason) throw new RestaurantError("invalid_request", "Give a reason for the void.");
  if (voidNeedsApproval(item))
    needApproval(actor, input.approvedBy, "Voiding an item the kitchen has seen needs a manager.");
  const [after] = await tx
    .update(posOrderItems)
    .set({
      kdsStatus: "void",
      awaitingApproval: false,
      voidedAt: sql`now()`,
      voidedBy: actor.userId,
      voidReason: reason,
      voidApprovedBy: voidNeedsApproval(item) ? (input.approvedBy ?? actor.userId) : null,
      version: sql`${posOrderItems.version} + 1`,
      updatedAt: sql`now()`,
    })
    .where(eq(posOrderItems.id, item.id))
    .returning();
  const order2 = await recalcOrder(tx, order.id);
  await orderEvent(tx, actor, order2);
  return { before: item, after: after!, order: order2 };
};

/**
 * Sets (or clears, with null) the order discount. Above the outlet's waiter
 * limit it needs a manager.
 */
export const setOrderDiscount = async (
  tx: Tx,
  actor: PosActor,
  input: {
    propertyId: string;
    orderId: string;
    discount: { kind: "percent"; bps: number } | { kind: "amount"; paisa: number } | null;
    reason?: string | null;
    approvedBy?: string | null;
  },
) => {
  const order = await loadOrder(tx, input.propertyId, input.orderId);
  if (order.status !== "open")
    throw new RestaurantError("transition_refused", "Only an open order can be discounted.");
  const { outlet } = await loadOutlet(tx, input.propertyId, order.outletId);
  const current = await recalcOrder(tx, order.id);
  let paisa: number;
  try {
    paisa = resolveDiscount(input.discount, current.subtotalPaisa);
  } catch (err) {
    throw new RestaurantError("invalid_request", (err as Error).message);
  }
  const reason = input.reason?.trim() || null;
  if (paisa > 0 && !reason)
    throw new RestaurantError("invalid_request", "Give a reason for the discount.");
  if (discountNeedsApproval(paisa, current.subtotalPaisa, outlet.waiterDiscountLimitBps)) {
    needApproval(
      actor,
      input.approvedBy,
      "This discount is above the waiter limit and needs a manager.",
    );
  }
  const approver =
    paisa > 0 && discountNeedsApproval(paisa, current.subtotalPaisa, outlet.waiterDiscountLimitBps)
      ? (input.approvedBy ?? actor.userId)
      : null;
  const after = await recalcOrder(tx, order.id, {
    discountPaisa: paisa,
    discountBps: input.discount?.kind === "percent" && paisa > 0 ? input.discount.bps : null,
    discountReason: paisa > 0 ? reason : null,
    discountApprovedBy: approver,
  });
  await orderEvent(tx, actor, after);
  return { before: current, after };
};

/** Voids a whole order. If the kitchen has seen any of it, a manager must approve. */
export const voidOrder = async (
  tx: Tx,
  actor: PosActor,
  input: { propertyId: string; orderId: string; reason: string; approvedBy?: string | null },
) => {
  const order = await loadOrder(tx, input.propertyId, input.orderId);
  requireLive(order);
  const reason = input.reason.trim();
  if (!reason) throw new RestaurantError("invalid_request", "Give a reason for the void.");
  const items = await tx.select().from(posOrderItems).where(eq(posOrderItems.orderId, order.id));
  const seen = items.some(voidNeedsApproval);
  if (seen)
    needApproval(actor, input.approvedBy, "Voiding an order the kitchen has seen needs a manager.");
  await tx
    .update(posOrderItems)
    .set({
      kdsStatus: "void",
      awaitingApproval: false,
      voidedAt: sql`now()`,
      voidedBy: actor.userId,
      voidReason: reason,
      version: sql`${posOrderItems.version} + 1`,
      updatedAt: sql`now()`,
    })
    .where(and(eq(posOrderItems.orderId, order.id), sql`${posOrderItems.kdsStatus} <> 'void'`));
  // Totals stay as they were, so reports can show what was voided.
  const [after] = await tx
    .update(posOrders)
    .set({
      status: "void",
      voidedAt: sql`now()`,
      voidedBy: actor.userId,
      voidReason: reason,
      voidApprovedBy: seen ? (input.approvedBy ?? actor.userId) : null,
      version: sql`${posOrders.version} + 1`,
      updatedAt: sql`now()`,
    })
    .where(eq(posOrders.id, order.id))
    .returning();
  await orderEvent(tx, actor, after!);
  return { before: order, after: after! };
};

/** The outlet's cash drawer, created if the outlet has none yet. */
const outletCashbox = async (tx: Tx, actor: PosActor & { userId: string }, order: Order) => {
  const find = () =>
    tx
      .select({ id: cashboxes.id })
      .from(cashboxes)
      .where(
        and(eq(cashboxes.outletId, order.outletId), eq(cashboxes.propertyId, order.propertyId)),
      );
  let [box] = await find();
  if (!box) {
    await setupCashboxes(tx, order.propertyId, actor);
    [box] = await find();
  }
  return box!;
};

/**
 * Settles an open order. Room service charged to the room becomes one folio
 * line on the guest's bill (service charge and VAT as on the order). Anything
 * else is paid at the outlet; cash goes into the outlet's open cashbox.
 */
export const settleOrder = async (
  tx: Tx,
  actor: PosActor & { userId: string },
  input: { propertyId: string; orderId: string; method: SettleMethod; expectedVersion?: number },
) => {
  const locked = await loadOrder(tx, input.propertyId, input.orderId);
  checkVersion(locked, input.expectedVersion);
  if (locked.status !== "open")
    throw new RestaurantError(
      locked.status === "needs_approval" ? "awaiting_approval" : "transition_refused",
      locked.status === "needs_approval"
        ? "Accept the guest's QR order first."
        : "This order is not open.",
    );
  const items = await tx.select().from(posOrderItems).where(eq(posOrderItems.orderId, locked.id));
  if (items.some((i) => i.awaitingApproval))
    throw new RestaurantError("awaiting_approval", "Accept or reject the guest's new items first.");
  if (!items.some((i) => i.kdsStatus !== "void"))
    throw new RestaurantError("nothing_to_settle", "There is nothing on this order to pay for.");
  if (input.method === "room" && locked.type !== "room_service")
    throw new RestaurantError("invalid_request", "Only room service can be charged to a room.");

  const order = await recalcOrder(tx, locked.id);
  const [property] = await tx
    .select({ rounding: properties.invoiceRoundingPaisa })
    .from(properties)
    .where(eq(properties.id, order.propertyId));
  const { rounding, due } = amountDue(order.totalPaisa, input.method, property?.rounding ?? 100);
  const links: {
    cashboxSessionId?: string;
    cashboxEntryId?: string;
    folioLineId?: string;
  } = {};

  if (input.method === "room") {
    const { outlet } = await loadOutlet(tx, order.propertyId, order.outletId);
    await inHouseStay(tx, order.propertyId, order.bookingId!, order.roomId!);
    const folio = await ensureFolio(tx, actor, order.propertyId, order.bookingId!);
    if (folio.status !== "open")
      throw new RestaurantError("folio_closed", "This guest's bill is already closed.");
    const net = order.subtotalPaisa - order.discountPaisa;
    const [line] = await tx
      .insert(folioLines)
      .values({
        tenantId: actor.tenantId,
        propertyId: order.propertyId,
        folioId: folio.id,
        kind: "extra",
        description: `Room service ${order.code} · ${outlet.name}`,
        amountPaisa: net,
        serviceChargePaisa: order.serviceChargePaisa,
        vatPaisa: order.vatPaisa,
        totalPaisa: order.totalPaisa,
        postedBy: actor.userId,
      })
      .returning({ id: folioLines.id });
    links.folioLineId = line!.id;
    const [bumped] = await tx
      .update(bookings)
      .set({ version: sql`${bookings.version} + 1`, updatedAt: new Date() })
      .where(eq(bookings.id, order.bookingId!))
      .returning({ version: bookings.version });
    await appendEvent(tx, {
      tenantId: actor.tenantId,
      propertyId: order.propertyId,
      topic: "booking.charged",
      entityId: order.bookingId!,
      version: bumped!.version,
      actorUserId: actor.userId,
    });
  } else if (input.method === "cash") {
    if (due <= 0)
      throw new RestaurantError("invalid_request", "There is no cash to collect on this order.");
    const box = await outletCashbox(tx, actor, order);
    const session = await requireOpenCashboxSession(tx, {
      propertyId: order.propertyId,
      cashboxId: box.id,
    });
    const entry = await postCashboxEntry(
      tx,
      {
        sessionId: session.sessionId,
        direction: "in",
        category: "restaurant_sales",
        amountPaisa: due,
        note: order.code,
        sourceType: "pos_order",
        sourceId: order.id,
      },
      actor,
    );
    links.cashboxSessionId = session.sessionId;
    links.cashboxEntryId = entry.entryId;
  }

  const [after] = await tx
    .update(posOrders)
    .set({
      status: "settled",
      settleMethod: input.method,
      paidPaisa: due,
      roundingPaisa: rounding,
      settledAt: sql`now()`,
      settledBy: actor.userId,
      ...links,
      version: sql`${posOrders.version} + 1`,
      updatedAt: sql`now()`,
    })
    .where(eq(posOrders.id, order.id))
    .returning();
  await orderEvent(tx, actor, after!);
  return after!;
};

export type { Order as PosOrderRow, OrderItem as PosOrderItemRow };
