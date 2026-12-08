import { and, eq, gt, gte, isNull, lt, or } from "drizzle-orm";
import { BD_WEEKEND_DAYS, type AvailabilityLoader, type IsoDate } from "@resovia/core/rates";
import type { Tx } from "../client";
import { bookingRooms } from "../schema/bookings";
import { rateOverrides, ratePlans, roomBlocks, roomTypes, rooms } from "../schema/rooms";

/**
 * Reads everything getAvailability needs for one property inside an existing
 * withTenant transaction, so RLS scopes every query.
 *
 *   await withTenant(ctx, (tx) => createGetAvailability(availabilityLoader(tx))(propertyId, from, to));
 *
 * Bookings are the booking_rooms rows that still hold inventory (tentative,
 * confirmed or checked in), one row per room, assigned or in the "No room" lane.
 */
export const availabilityLoader =
  (tx: Tx): AvailabilityLoader =>
  async (propertyId: string, from: IsoDate, to: IsoDate) => {
    // Sequential on purpose: one transaction is one connection.
    const types = await tx.select().from(roomTypes).where(eq(roomTypes.propertyId, propertyId));
    const roomRows = await tx.select().from(rooms).where(eq(rooms.propertyId, propertyId));
    const blocks = await tx
      .select()
      .from(roomBlocks)
      .where(
        and(
          eq(roomBlocks.propertyId, propertyId),
          lt(roomBlocks.startDate, to),
          or(isNull(roomBlocks.endDate), gt(roomBlocks.endDate, from)),
        ),
      );
    const plans = await tx
      .select()
      .from(ratePlans)
      .where(and(eq(ratePlans.propertyId, propertyId), eq(ratePlans.isActive, true)));
    const overrides = await tx
      .select()
      .from(rateOverrides)
      .where(
        and(
          eq(rateOverrides.propertyId, propertyId),
          gte(rateOverrides.date, from),
          lt(rateOverrides.date, to),
        ),
      );

    const held = await tx
      .select({
        roomTypeId: bookingRooms.roomTypeId,
        checkIn: bookingRooms.checkIn,
        checkOut: bookingRooms.checkOut,
      })
      .from(bookingRooms)
      .where(
        and(
          eq(bookingRooms.propertyId, propertyId),
          eq(bookingRooms.holdsInventory, true),
          lt(bookingRooms.checkIn, to),
          gt(bookingRooms.checkOut, from),
        ),
      );

    return {
      weekendDays: [...BD_WEEKEND_DAYS],
      roomTypes: types
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
        .map((t) => ({ id: t.id, name: t.name, baseRate: t.baseRatePaisa, isActive: t.isActive })),
      rooms: roomRows.map((r) => ({ id: r.id, roomTypeId: r.roomTypeId, isActive: r.isActive })),
      blocks: blocks.map((b) => ({ roomId: b.roomId, startDate: b.startDate, endDate: b.endDate })),
      bookings: held.map((b) => ({ ...b, quantity: 1 })),
      ratePlans: plans.map((p) => ({
        id: p.id,
        kind: p.kind,
        roomTypeId: p.roomTypeId,
        startDate: p.startDate,
        endDate: p.endDate,
        daysOfWeek: p.daysOfWeek,
        adjustment: { mode: p.adjustmentMode, value: p.adjustmentValue },
        priority: p.priority,
        isActive: p.isActive,
      })),
      overrides: overrides.map((o) => ({
        roomTypeId: o.roomTypeId,
        date: o.date,
        price: o.pricePaisa,
        closed: o.closed,
        minStay: o.minStay,
      })),
    };
  };
