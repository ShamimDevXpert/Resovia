import type { TableStatus } from "@resovia/core/restaurant";
import { and, asc, eq, sql } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import type { Tx } from "../client";
import { pgError } from "../cashbox/errors";
import { posOrders, restaurantTables } from "../schema/restaurant";
import { checkVersion, loadOutlet, type PosActor } from "./context";
import { RestaurantError } from "./errors";

/** 24 url-safe characters (18 random bytes): unguessable, short enough for a QR code. */
export const newQrToken = () => randomBytes(18).toString("base64url");

export type TableInput = {
  name?: string;
  seats?: number;
  area?: string | null;
  status?: TableStatus;
  sort?: number;
};

const check = (input: TableInput) => {
  if (input.name !== undefined) {
    const n = input.name.trim();
    if (n.length < 1 || n.length > 20)
      throw new RestaurantError("invalid_request", "Give the table a short name, like T1.");
  }
  if (
    input.seats !== undefined &&
    (!Number.isInteger(input.seats) || input.seats < 1 || input.seats > 50)
  )
    throw new RestaurantError("invalid_request", "Seats must be 1 to 50.");
};

const duplicate = (err: unknown) => {
  if (pgError(err)?.constraint === "restaurant_tables_name_uq")
    return new RestaurantError("invalid_request", "There is already a table with that name.");
  return err;
};

export const listTables = async (tx: Tx, propertyId: string, outletId: string) => {
  await loadOutlet(tx, propertyId, outletId);
  return tx
    .select()
    .from(restaurantTables)
    .where(eq(restaurantTables.outletId, outletId))
    .orderBy(asc(restaurantTables.sort), asc(restaurantTables.name));
};

export const createTable = async (
  tx: Tx,
  actor: PosActor,
  input: TableInput & { propertyId: string; outletId: string; name: string },
) => {
  await loadOutlet(tx, input.propertyId, input.outletId);
  check(input);
  try {
    const [row] = await tx
      .insert(restaurantTables)
      .values({
        tenantId: actor.tenantId,
        propertyId: input.propertyId,
        outletId: input.outletId,
        name: input.name.trim(),
        seats: input.seats ?? 4,
        area: input.area?.trim() || null,
        status: input.status ?? "active",
        sort: input.sort ?? 0,
        qrToken: newQrToken(),
      })
      .returning();
    return row!;
  } catch (err) {
    throw duplicate(err);
  }
};

const loadTable = async (tx: Tx, propertyId: string, tableId: string) => {
  const [row] = await tx
    .select()
    .from(restaurantTables)
    .where(and(eq(restaurantTables.id, tableId), eq(restaurantTables.propertyId, propertyId)));
  if (!row) throw new RestaurantError("not_found", "Table not found.");
  return row;
};

export const updateTable = async (
  tx: Tx,
  input: TableInput & { propertyId: string; tableId: string; expectedVersion?: number },
) => {
  const before = await loadTable(tx, input.propertyId, input.tableId);
  checkVersion(before, input.expectedVersion);
  check(input);
  try {
    const [after] = await tx
      .update(restaurantTables)
      .set({
        ...(input.name !== undefined && { name: input.name.trim() }),
        ...(input.seats !== undefined && { seats: input.seats }),
        ...(input.area !== undefined && { area: input.area?.trim() || null }),
        ...(input.status !== undefined && { status: input.status }),
        ...(input.sort !== undefined && { sort: input.sort }),
        version: sql`${restaurantTables.version} + 1`,
        updatedAt: sql`now()`,
      })
      .where(eq(restaurantTables.id, before.id))
      .returning();
    return { before, after: after! };
  } catch (err) {
    throw duplicate(err);
  }
};

/** A new QR token: printed codes for the old one stop working at once. */
export const rotateTableQr = async (tx: Tx, input: { propertyId: string; tableId: string }) => {
  const before = await loadTable(tx, input.propertyId, input.tableId);
  const [after] = await tx
    .update(restaurantTables)
    .set({
      qrToken: newQrToken(),
      version: sql`${restaurantTables.version} + 1`,
      updatedAt: sql`now()`,
    })
    .where(eq(restaurantTables.id, before.id))
    .returning();
  return after!;
};

/** Deletes a table that never had an order; others can only be closed. */
export const deleteTable = async (tx: Tx, input: { propertyId: string; tableId: string }) => {
  const before = await loadTable(tx, input.propertyId, input.tableId);
  const [used] = await tx
    .select({ id: posOrders.id })
    .from(posOrders)
    .where(eq(posOrders.tableId, before.id))
    .limit(1);
  if (used)
    throw new RestaurantError(
      "in_use",
      "This table has orders on record. Close it instead of deleting it.",
    );
  await tx.delete(restaurantTables).where(eq(restaurantTables.id, before.id));
  return before;
};
