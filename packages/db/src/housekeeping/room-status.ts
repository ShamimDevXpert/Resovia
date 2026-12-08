import { todayIn, type IsoDate } from "@resovia/core/rates";
import { and, eq, gt, isNull, lte, or } from "drizzle-orm";
import type { Tx } from "../client";
import { roomBlocks, rooms } from "../schema/rooms";
import { properties } from "../schema/tenancy";

/** The property's business date and time zone. */
export const propertyClock = async (tx: Tx, propertyId: string) => {
  const [p] = await tx
    .select({ timezone: properties.timezone, checkInTime: properties.checkInTime })
    .from(properties)
    .where(eq(properties.id, propertyId));
  const timeZone = p?.timezone ?? "Asia/Dhaka";
  return { timeZone, checkInTime: p?.checkInTime ?? "14:00", today: todayIn(timeZone) };
};

/** The out-of-order block covering `date` for a room, if any. */
export const blockOn = async (tx: Tx, roomId: string, date: IsoDate) => {
  const [block] = await tx
    .select()
    .from(roomBlocks)
    .where(
      and(
        eq(roomBlocks.roomId, roomId),
        lte(roomBlocks.startDate, date),
        or(isNull(roomBlocks.endDate), gt(roomBlocks.endDate, date)),
      ),
    );
  return block;
};

/** Any block that is current or starts later (overlaps [date, ∞)). */
export const blockFrom = async (tx: Tx, roomId: string, date: IsoDate) => {
  const [block] = await tx
    .select()
    .from(roomBlocks)
    .where(
      and(
        eq(roomBlocks.roomId, roomId),
        or(isNull(roomBlocks.endDate), gt(roomBlocks.endDate, date)),
      ),
    );
  return block;
};

/**
 * room_blocks is the source of truth for out of order. Keeps rooms.status in
 * step for today: a room under a block is out_of_order; a room that was
 * out_of_order with no block today goes back to vacant_dirty (needs a check).
 */
export const syncRoomStatus = async (tx: Tx, roomId: string, today: IsoDate): Promise<void> => {
  const [room] = await tx.select({ status: rooms.status }).from(rooms).where(eq(rooms.id, roomId));
  if (!room) return;
  const blocked = Boolean(await blockOn(tx, roomId, today));
  const next = blocked
    ? "out_of_order"
    : room.status === "out_of_order"
      ? "vacant_dirty"
      : room.status;
  if (next !== room.status) {
    await tx
      .update(rooms)
      .set({
        status: next,
        ...(next === "vacant_dirty" ? { housekeepingStatus: "dirty" as const } : {}),
        updatedAt: new Date(),
      })
      .where(eq(rooms.id, roomId));
  }
};
