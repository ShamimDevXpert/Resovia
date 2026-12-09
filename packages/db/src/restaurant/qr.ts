import { QR_TOKEN_PATTERN } from "@resovia/core/restaurant";
import { and, eq, inArray, sql } from "drizzle-orm";
import { getDb, type Db, type Tx } from "../client";
import { posOrderItems, posOrders, restaurantTables } from "../schema/restaurant";
import { properties } from "../schema/tenancy";
import { effectiveRates, loadOutlet } from "./context";
import { RestaurantError } from "./errors";
import { getMenu } from "./menu";
import { addOrderItems, createOrder, type ItemRequest } from "./orders";

export type QrTable = { tenantId: string; propertyId: string; outletId: string; tableId: string };

/**
 * Finds the table a QR token names, before any tenant is known (SECURITY
 * DEFINER lookup, one row at most). Everything after runs under RLS.
 */
export const lookupQrTable = async (token: string, db: Db = getDb()): Promise<QrTable | null> => {
  if (!QR_TOKEN_PATTERN.test(token)) return null;
  const res = await db.execute(sql`select * from app.find_restaurant_table(${token})`);
  const r = res.rows[0] as Record<string, string> | undefined;
  if (!r) return null;
  return {
    tenantId: r.tenant_id!,
    propertyId: r.property_id!,
    outletId: r.outlet_id!,
    tableId: r.table_id!,
  };
};

const liveOrderOf = async (tx: Tx, tableId: string) => {
  const [order] = await tx
    .select()
    .from(posOrders)
    .where(
      and(eq(posOrders.tableId, tableId), inArray(posOrders.status, ["open", "needs_approval"])),
    );
  return order ?? null;
};

/** What the guest's phone shows: the outlet, the table, the menu and what this table has ordered. */
export const getQrMenu = async (tx: Tx, found: QrTable) => {
  const { outlet, property } = await loadOutlet(tx, found.propertyId, found.outletId);
  const [table] = await tx
    .select()
    .from(restaurantTables)
    .where(eq(restaurantTables.id, found.tableId));
  const order = await liveOrderOf(tx, found.tableId);
  const items = order
    ? await tx
        .select({
          name: posOrderItems.name,
          nameBn: posOrderItems.nameBn,
          quantity: posOrderItems.quantity,
          kdsStatus: posOrderItems.kdsStatus,
          awaitingApproval: posOrderItems.awaitingApproval,
        })
        .from(posOrderItems)
        .where(and(eq(posOrderItems.orderId, order.id), sql`${posOrderItems.kdsStatus} <> 'void'`))
        .orderBy(posOrderItems.createdAt)
    : [];
  const open = outlet.isActive && outlet.qrOrdering && table?.status === "active";
  return {
    property: { name: property.name },
    outlet: { name: outlet.name },
    table: { name: table?.name ?? "" },
    ordering: open,
    rates: effectiveRates(outlet, property),
    menu: open ? await getMenu(tx, found.propertyId, found.outletId) : [],
    order: order ? { code: order.code, totalPaisa: order.totalPaisa, items } : null,
  };
};

const MAX_PENDING_ITEMS = 30;

/**
 * A guest orders from the table's QR page. The items wait as "Needs approval"
 * until a waiter accepts them; a table with an order already gets them added.
 */
export const placeQrOrder = async (
  tx: Tx,
  found: QrTable,
  input: { items: ItemRequest[]; guestName?: string | null; note?: string | null },
) => {
  const { outlet } = await loadOutlet(tx, found.propertyId, found.outletId);
  if (!outlet.isActive || !outlet.qrOrdering)
    throw new RestaurantError(
      "qr_disabled",
      "Ordering from the table is off. Please ask a waiter.",
    );
  const [table] = await tx
    .select({ status: restaurantTables.status })
    .from(restaurantTables)
    .where(eq(restaurantTables.id, found.tableId));
  if (table?.status !== "active")
    throw new RestaurantError("table_closed", "This table is closed. Please ask a waiter.");
  const actor = { tenantId: found.tenantId, userId: null, canApprove: false };
  const existing = await liveOrderOf(tx, found.tableId);
  if (existing) {
    const [pending] = await tx
      .select({ n: sql<number>`coalesce(sum(${posOrderItems.quantity}), 0)::int` })
      .from(posOrderItems)
      .where(and(eq(posOrderItems.orderId, existing.id), eq(posOrderItems.awaitingApproval, true)));
    const adding = input.items.reduce((s, i) => s + i.quantity, 0);
    if ((pending?.n ?? 0) + adding > MAX_PENDING_ITEMS)
      throw new RestaurantError(
        "too_many_pending",
        "Your earlier order is still waiting for a waiter. Please wait a moment.",
      );
    return addOrderItems(tx, actor, {
      propertyId: found.propertyId,
      orderId: existing.id,
      items: input.items,
      source: "qr",
    });
  }
  if (input.items.reduce((s, i) => s + i.quantity, 0) > MAX_PENDING_ITEMS)
    throw new RestaurantError("too_many_pending", "That is a big order. Please ask a waiter.");
  const [property] = await tx
    .select({ id: properties.id })
    .from(properties)
    .where(eq(properties.id, found.propertyId));
  if (!property) throw new RestaurantError("not_found", "Not found.");
  return createOrder(tx, actor, {
    propertyId: found.propertyId,
    outletId: found.outletId,
    type: "dine_in",
    tableId: found.tableId,
    guestName: input.guestName,
    note: input.note,
    items: input.items,
    source: "qr",
  });
};
