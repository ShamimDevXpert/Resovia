import { and, asc, eq, sql } from "drizzle-orm";
import type { Tx } from "../client";
import { setupCashboxes } from "../cashbox/writes";
import { outlets, properties } from "../schema/tenancy";
import { checkVersion, effectiveRates, loadOutlet, type PosActor } from "./context";
import { RestaurantError } from "./errors";

export type OutletView = {
  id: string;
  name: string;
  kind: "restaurant" | "bar" | "cafe" | "room_service";
  isActive: boolean;
  serviceChargeBps: number | null;
  vatBps: number | null;
  effective: { serviceChargeBps: number; vatBps: number };
  waiterDiscountLimitBps: number;
  qrOrdering: boolean;
  kdsSound: boolean;
  version: number;
};

const toView = (
  o: typeof outlets.$inferSelect,
  p: { serviceChargeBps: number; vatBps: number },
): OutletView => ({
  id: o.id,
  name: o.name,
  kind: o.kind,
  isActive: o.isActive,
  serviceChargeBps: o.serviceChargeBps,
  vatBps: o.vatBps,
  effective: effectiveRates(o, p),
  waiterDiscountLimitBps: o.waiterDiscountLimitBps,
  qrOrdering: o.qrOrdering,
  kdsSound: o.kdsSound,
  version: o.version,
});

/**
 * The property's outlets. A property without one (a new restaurant tenant)
 * gets a first outlet named after it, with its cash drawer, on first look.
 */
export const listOutlets = async (
  tx: Tx,
  propertyId: string,
  actor?: PosActor,
): Promise<OutletView[]> => {
  const [property] = await tx.select().from(properties).where(eq(properties.id, propertyId));
  if (!property) throw new RestaurantError("not_found", "Property not found.");
  let rows = await tx
    .select()
    .from(outlets)
    .where(eq(outlets.propertyId, propertyId))
    .orderBy(asc(outlets.createdAt), asc(outlets.name));
  if (rows.length === 0 && actor?.userId) {
    await tx.insert(outlets).values({
      tenantId: actor.tenantId,
      propertyId,
      name: property.type === "restaurant" ? property.name : "Restaurant",
      kind: "restaurant",
    });
    await setupCashboxes(tx, propertyId, { tenantId: actor.tenantId, userId: actor.userId });
    rows = await tx.select().from(outlets).where(eq(outlets.propertyId, propertyId));
  }
  return rows.map((o) => toView(o, property));
};

export type OutletInput = {
  name?: string;
  kind?: "restaurant" | "bar" | "cafe" | "room_service";
  isActive?: boolean;
  serviceChargeBps?: number | null;
  vatBps?: number | null;
  waiterDiscountLimitBps?: number;
  qrOrdering?: boolean;
  kdsSound?: boolean;
};

const checkBps = (v: number | null | undefined, label: string) => {
  if (v != null && (!Number.isInteger(v) || v < 0 || v > 10_000))
    throw new RestaurantError("invalid_request", `${label} must be between 0% and 100%.`);
};

/** A new outlet (restaurant, bar, café) with its own cash drawer. */
export const createOutlet = async (
  tx: Tx,
  actor: PosActor & { userId: string },
  propertyId: string,
  input: OutletInput & { name: string },
) => {
  checkBps(input.serviceChargeBps, "Service charge");
  checkBps(input.vatBps, "VAT");
  checkBps(input.waiterDiscountLimitBps, "The waiter discount limit");
  const name = input.name.trim();
  if (!name) throw new RestaurantError("invalid_request", "Give the outlet a name.");
  const [row] = await tx
    .insert(outlets)
    .values({
      tenantId: actor.tenantId,
      propertyId,
      name,
      kind: input.kind ?? "restaurant",
      serviceChargeBps: input.serviceChargeBps ?? null,
      vatBps: input.vatBps ?? null,
      waiterDiscountLimitBps: input.waiterDiscountLimitBps ?? 1000,
      qrOrdering: input.qrOrdering ?? true,
      kdsSound: input.kdsSound ?? true,
    })
    .returning();
  await setupCashboxes(tx, propertyId, actor);
  return row!;
};

/** Outlet settings: name, tax overrides, waiter discount limit, QR ordering, KDS sound. */
export const updateOutlet = async (
  tx: Tx,
  propertyId: string,
  outletId: string,
  input: OutletInput & { expectedVersion?: number },
) => {
  const { outlet: before } = await loadOutlet(tx, propertyId, outletId);
  checkVersion(before, input.expectedVersion);
  checkBps(input.serviceChargeBps, "Service charge");
  checkBps(input.vatBps, "VAT");
  checkBps(input.waiterDiscountLimitBps, "The waiter discount limit");
  if (input.name !== undefined && !input.name.trim())
    throw new RestaurantError("invalid_request", "Give the outlet a name.");
  const [after] = await tx
    .update(outlets)
    .set({
      ...(input.name !== undefined && { name: input.name.trim() }),
      ...(input.kind !== undefined && { kind: input.kind }),
      ...(input.isActive !== undefined && { isActive: input.isActive }),
      ...(input.serviceChargeBps !== undefined && { serviceChargeBps: input.serviceChargeBps }),
      ...(input.vatBps !== undefined && { vatBps: input.vatBps }),
      ...(input.waiterDiscountLimitBps !== undefined && {
        waiterDiscountLimitBps: input.waiterDiscountLimitBps,
      }),
      ...(input.qrOrdering !== undefined && { qrOrdering: input.qrOrdering }),
      ...(input.kdsSound !== undefined && { kdsSound: input.kdsSound }),
      version: sql`${outlets.version} + 1`,
      updatedAt: sql`now()`,
    })
    .where(and(eq(outlets.id, outletId), eq(outlets.propertyId, propertyId)))
    .returning();
  return { before, after: after! };
};
