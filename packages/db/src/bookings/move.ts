import {
  assignAll,
  assignRoom,
  moveBooking,
  type MoveRequest,
  type MoveResult,
} from "@resovia/core/bookings";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Tx } from "../client";
import { bookingRooms, bookings, guests } from "../schema/bookings";
import { rooms } from "../schema/rooms";
import {
  appendEvent,
  loadBoardContext,
  lockRoomTypes,
  propertyToday,
  toBookingLine,
  windowAround,
} from "./context";
import { BookingError, isDoubleBooking, ROOM_UNAVAILABLE_MESSAGE } from "./errors";

type Ctx = { tenantId: string; userId: string; now?: Date };

/** Re-derives the booking's dates and total from its rooms, bumps the version and returns it. */
const syncBooking = async (tx: Tx, bookingId: string) => {
  const [row] = await tx
    .update(bookings)
    .set({
      checkIn: sql`(select min(check_in) from booking_rooms where booking_id = ${bookingId})`,
      checkOut: sql`(select max(check_out) from booking_rooms where booking_id = ${bookingId})`,
      totalPaisa: sql`greatest(0, (select coalesce(sum(r), 0) from booking_rooms, unnest(nightly_rates) r where booking_id = ${bookingId}) - ${bookings.discountPaisa})`,
      version: sql`${bookings.version} + 1`,
      updatedAt: new Date(),
    })
    .where(eq(bookings.id, bookingId))
    .returning();
  return row!;
};

export type MoveLineInput = MoveRequest & {
  propertyId: string;
  lineId: string;
  /** The booking version the screen showed. A mismatch means someone else changed it first. */
  expectedVersion: number;
};

export type MoveLineResult =
  | Exclude<MoveResult, { kind: "ok" }>
  | (Extract<MoveResult, { kind: "ok" }> & { version: number; before: unknown; after: unknown });

/**
 * Applies a drag from the calendar: locks the booking and the room types
 * involved, re-checks the move against fresh data with the core rules and
 * writes it. The exclusion constraint stays the last word on clashes.
 */
export const moveBookingLine = async (
  tx: Tx,
  input: MoveLineInput,
  ctx: Ctx,
): Promise<MoveLineResult> => {
  const [found] = await tx
    .select({ line: bookingRooms, booking: bookings })
    .from(bookingRooms)
    .innerJoin(bookings, eq(bookings.id, bookingRooms.bookingId))
    .where(and(eq(bookingRooms.id, input.lineId), eq(bookingRooms.propertyId, input.propertyId)));
  if (!found) throw new BookingError("not_found", "Booking not found.");

  // Row lock first, then the version check, so two drags of one booking queue up.
  const [locked] = await tx
    .select({ version: bookings.version })
    .from(bookings)
    .where(eq(bookings.id, found.booking.id))
    .for("update");
  if (locked!.version !== input.expectedVersion) {
    throw new BookingError(
      "stale_version",
      "Someone else changed this booking. It has been reloaded.",
      {
        version: locked!.version,
      },
    );
  }

  const targetType =
    input.roomId === null
      ? found.line.roomTypeId
      : (
          await tx
            .select({ roomTypeId: rooms.roomTypeId })
            .from(rooms)
            .where(and(eq(rooms.id, input.roomId), eq(rooms.propertyId, input.propertyId)))
        )[0]?.roomTypeId;
  await lockRoomTypes(tx, input.propertyId, [
    found.line.roomTypeId,
    ...(targetType ? [targetType] : []),
  ]);

  const today = await propertyToday(tx, input.propertyId, ctx.now);
  const line = toBookingLine(found.line, found.booking.status);
  const checkOut = input.checkOut;
  const window = windowAround([
    line,
    { checkIn: input.checkIn, checkOut: checkOut ?? line.checkOut },
  ]);
  const board = await loadBoardContext(tx, input.propertyId, window.from, window.to, today);

  const result = moveBooking(line, input, board);
  if (result.kind !== "ok") return result;

  try {
    await tx
      .update(bookingRooms)
      .set({
        roomId: result.line.roomId,
        roomTypeId: result.line.roomTypeId,
        checkIn: result.line.checkIn,
        checkOut: result.line.checkOut,
        nightlyRates: result.line.nightlyRates,
        priceMode: result.line.priceMode,
        updatedAt: new Date(),
      })
      .where(eq(bookingRooms.id, line.id));
  } catch (err) {
    if (isDoubleBooking(err)) throw new BookingError("room_unavailable", ROOM_UNAVAILABLE_MESSAGE);
    throw err;
  }
  const booking = await syncBooking(tx, found.booking.id);
  await appendEvent(tx, {
    tenantId: ctx.tenantId,
    propertyId: input.propertyId,
    topic: "booking.moved",
    entityId: booking.id,
    version: booking.version,
    actorUserId: ctx.userId,
  });

  const snapshot = (l: typeof line) => ({
    lineId: l.id,
    roomId: l.roomId,
    roomTypeId: l.roomTypeId,
    checkIn: l.checkIn,
    checkOut: l.checkOut,
    total: l.nightlyRates.reduce((a, b) => a + b, 0),
    priceMode: l.priceMode,
  });
  return {
    ...result,
    version: booking.version,
    before: snapshot(line),
    after: snapshot(result.line),
  };
};

/**
 * Puts one "No room" line, or every one in the window, into the best free
 * room. Returns the lines it placed and the ones that found no room.
 */
export const autoAssign = async (
  tx: Tx,
  input: { propertyId: string; lineId?: string; from?: string; to?: string },
  ctx: Ctx,
) => {
  const today = await propertyToday(tx, input.propertyId, ctx.now);
  const unassigned = await tx
    .select({ line: bookingRooms, status: bookings.status, preferences: guests.preferences })
    .from(bookingRooms)
    .innerJoin(bookings, eq(bookings.id, bookingRooms.bookingId))
    .innerJoin(guests, eq(guests.id, bookings.guestId))
    .where(
      and(
        eq(bookingRooms.propertyId, input.propertyId),
        eq(bookingRooms.holdsInventory, true),
        isNull(bookingRooms.roomId),
        ...(input.lineId ? [eq(bookingRooms.id, input.lineId)] : []),
        ...(input.from
          ? [sql`${bookingRooms.checkOut} > ${input.from}`]
          : [sql`${bookingRooms.checkOut} > ${today}`]),
        ...(input.to ? [sql`${bookingRooms.checkIn} < ${input.to}`] : []),
      ),
    );
  if (unassigned.length === 0) return { assigned: [], unassigned: [] };

  await lockRoomTypes(
    tx,
    input.propertyId,
    unassigned.map((u) => u.line.roomTypeId),
  );
  const window = windowAround(unassigned.map((u) => u.line));
  const board = await loadBoardContext(tx, input.propertyId, window.from, window.to, today);
  const preferences = Object.fromEntries(unassigned.map((u) => [u.line.bookingId, u.preferences]));

  let plan: { assigned: { lineId: string; roomId: string }[]; unassigned: string[] };
  if (input.lineId) {
    const target = board.lines.find((l) => l.id === input.lineId);
    const pick = target ? assignRoom(target, board, preferences[target.bookingId]) : null;
    plan = pick
      ? { assigned: [{ lineId: input.lineId, roomId: pick.roomId }], unassigned: [] }
      : { assigned: [], unassigned: [input.lineId] };
  } else {
    const ids = new Set(unassigned.map((u) => u.line.id));
    const result = assignAll(board, preferences);
    plan = {
      assigned: result.assigned.filter((a) => ids.has(a.lineId)),
      unassigned: result.unassigned.filter((id) => ids.has(id)),
    };
  }

  const touched = new Set<string>();
  for (const { lineId, roomId } of plan.assigned) {
    await tx
      .update(bookingRooms)
      .set({ roomId, updatedAt: new Date() })
      .where(eq(bookingRooms.id, lineId));
    touched.add(unassigned.find((u) => u.line.id === lineId)!.line.bookingId);
  }
  if (touched.size > 0) {
    const updated = await tx
      .update(bookings)
      .set({ version: sql`${bookings.version} + 1`, updatedAt: new Date() })
      .where(inArray(bookings.id, [...touched]))
      .returning({ id: bookings.id, version: bookings.version });
    for (const b of updated) {
      await appendEvent(tx, {
        tenantId: ctx.tenantId,
        propertyId: input.propertyId,
        topic: "booking.assigned",
        entityId: b.id,
        version: b.version,
        actorUserId: ctx.userId,
      });
    }
  }
  return plan;
};
