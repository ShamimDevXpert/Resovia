import { and, eq, sql } from "drizzle-orm";
import type { Tx } from "../client";
import { appendEvent } from "../bookings/context";
import { documentCounters } from "../schema/folios";
import { outlets, properties } from "../schema/tenancy";
import { RestaurantError } from "./errors";

/**
 * Who is acting. `userId` is null for a guest ordering by QR. `canApprove` is
 * true for staff whose role holds restaurant:approve (managers); waiters need a
 * manager's PIN for voids and big discounts, checked by the API first.
 */
export type PosActor = {
  tenantId: string;
  userId: string | null;
  canApprove: boolean;
};

export const ORDER_TOPIC = "restaurant.order_changed";

/** Tells live screens (POS, KDS, orders) that an order changed. */
export const orderEvent = (
  tx: Tx,
  actor: PosActor,
  order: { id: string; propertyId: string; version: number },
) =>
  appendEvent(tx, {
    tenantId: actor.tenantId,
    propertyId: order.propertyId,
    topic: ORDER_TOPIC,
    entityId: order.id,
    version: order.version,
    actorUserId: actor.userId,
  });

/** The outlet, checked to belong to the property. */
export const loadOutlet = async (tx: Tx, propertyId: string, outletId: string) => {
  const [row] = await tx
    .select({ outlet: outlets, property: properties })
    .from(outlets)
    .innerJoin(properties, eq(properties.id, outlets.propertyId))
    .where(and(eq(outlets.id, outletId), eq(outlets.propertyId, propertyId)));
  if (!row) throw new RestaurantError("not_found", "Outlet not found.");
  return row;
};

/** Service charge and VAT for an outlet: its own rate, else the property's. */
export const effectiveRates = (
  outlet: { serviceChargeBps: number | null; vatBps: number | null },
  property: { serviceChargeBps: number; vatBps: number },
) => ({
  serviceChargeBps: outlet.serviceChargeBps ?? property.serviceChargeBps,
  vatBps: outlet.vatBps ?? property.vatBps,
});

/** Next order number for the property, serialised by the counter row lock. */
export const nextOrderNumber = async (
  tx: Tx,
  tenantId: string,
  propertyId: string,
): Promise<number> => {
  const [row] = await tx
    .insert(documentCounters)
    .values({ tenantId, propertyId, kind: "pos_order", lastValue: 1 })
    .onConflictDoUpdate({
      target: [documentCounters.tenantId, documentCounters.propertyId, documentCounters.kind],
      set: { lastValue: sql`${documentCounters.lastValue} + 1` },
    })
    .returning({ value: documentCounters.lastValue });
  return row!.value;
};

export const checkVersion = (row: { version: number }, expected?: number | null) => {
  if (expected != null && expected !== row.version) {
    throw new RestaurantError(
      "stale_version",
      "Someone else changed this just now. Refresh and try again.",
      { version: row.version },
    );
  }
};
