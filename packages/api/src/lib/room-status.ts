import { todayIn, type IsoDate } from "@resovia/core/rates";
import { schema, type Tx } from "@resovia/db";
import { and, eq, gt, isNull, lte, or } from "drizzle-orm";

/** The property's business date (its own time zone). */
export async function businessDate(tx: Tx, propertyId: string): Promise<IsoDate> {
  const [p] = await tx
    .select({ timezone: schema.properties.timezone })
    .from(schema.properties)
    .where(eq(schema.properties.id, propertyId));
  return todayIn(p?.timezone ?? "Asia/Dhaka");
}

/** The out-of-order block covering `date` for a room, if any. */
export async function blockOn(tx: Tx, roomId: string, date: IsoDate) {
  const [block] = await tx
    .select()
    .from(schema.roomBlocks)
    .where(
      and(
        eq(schema.roomBlocks.roomId, roomId),
        lte(schema.roomBlocks.startDate, date),
        or(isNull(schema.roomBlocks.endDate), gt(schema.roomBlocks.endDate, date)),
      ),
    );
  return block;
}

/**
 * room_blocks is the source of truth for out of order. Keeps rooms.status in
 * step for today: a room under a block is out_of_order; a room that was
 * out_of_order with no block today goes back to vacant_dirty (needs a check).
 */
export async function syncRoomStatus(tx: Tx, roomId: string, today: IsoDate): Promise<void> {
  const [room] = await tx
    .select({ status: schema.rooms.status })
    .from(schema.rooms)
    .where(eq(schema.rooms.id, roomId));
  if (!room) return;
  const blocked = Boolean(await blockOn(tx, roomId, today));
  const next = blocked
    ? "out_of_order"
    : room.status === "out_of_order"
      ? "vacant_dirty"
      : room.status;
  if (next !== room.status) {
    await tx
      .update(schema.rooms)
      .set({ status: next, updatedAt: new Date() })
      .where(eq(schema.rooms.id, roomId));
  }
}
