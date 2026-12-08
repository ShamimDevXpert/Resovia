import type { BoardContext, BoardRoom, BookingLine } from "@resovia/core/bookings";
import {
  addDays,
  createGetAvailability,
  type IsoDate,
  type RoomTypeAvailability,
} from "@resovia/core/rates";
import { and, eq, gt, inArray, isNull, lt, or, sql } from "drizzle-orm";
import type { Tx } from "../client";
import { availabilityLoader } from "../rooms/availability-loader";
import { bookingRooms, bookings, propertyEvents } from "../schema/bookings";
import { roomBlocks, roomTypes, rooms } from "../schema/rooms";
import { properties } from "../schema/tenancy";

/** Assignment looks this far either side of a stay to score gaps. */
export const NEIGHBOUR_NIGHTS = 31;

/** The property's business date: today in its own time zone. */
export const businessDate = (timeZone: string, now: Date = new Date()): IsoDate =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);

export const propertyToday = async (tx: Tx, propertyId: string, now?: Date): Promise<IsoDate> => {
  const [p] = await tx
    .select({ timezone: properties.timezone })
    .from(properties)
    .where(eq(properties.id, propertyId));
  if (!p) throw new Error("property not found");
  return businessDate(p.timezone, now);
};

/**
 * Serialises inventory writes for one room type: two people booking the last
 * room of a type wait on each other here, then re-check inventory. Keys are
 * sorted so two writes touching the same types can never deadlock.
 */
export const lockRoomTypes = async (tx: Tx, propertyId: string, roomTypeIds: string[]) => {
  for (const id of [...new Set(roomTypeIds)].sort()) {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`inventory:${propertyId}:${id}`}, 0))`,
    );
  }
};

export type LoadedBoard = BoardContext & {
  availability: RoomTypeAvailability[];
  from: IsoDate;
  to: IsoDate;
};

export const toBookingLine = (
  row: typeof bookingRooms.$inferSelect,
  status: (typeof bookings.$inferSelect)["status"],
): BookingLine => ({
  id: row.id,
  bookingId: row.bookingId,
  bookingStatus: status,
  roomTypeId: row.roomTypeId,
  roomId: row.roomId,
  checkIn: row.checkIn,
  checkOut: row.checkOut,
  nightlyRates: row.nightlyRates,
  priceMode: row.priceMode,
});

/**
 * Everything the booking rules need for [from, to) on one property: rooms,
 * out-of-order blocks, live booking lines and a rate-table price per type and night.
 */
export const loadBoardContext = async (
  tx: Tx,
  propertyId: string,
  from: IsoDate,
  to: IsoDate,
  today: IsoDate,
): Promise<LoadedBoard> => {
  const roomRows = await tx
    .select({
      id: rooms.id,
      number: rooms.number,
      roomTypeId: rooms.roomTypeId,
      isActive: rooms.isActive,
      floor: rooms.floor,
      features: rooms.features,
      status: rooms.status,
      typeActive: roomTypes.isActive,
    })
    .from(rooms)
    .innerJoin(roomTypes, eq(roomTypes.id, rooms.roomTypeId))
    .where(eq(rooms.propertyId, propertyId));

  const blocks = await tx
    .select({
      roomId: roomBlocks.roomId,
      startDate: roomBlocks.startDate,
      endDate: roomBlocks.endDate,
    })
    .from(roomBlocks)
    .where(
      and(
        eq(roomBlocks.propertyId, propertyId),
        lt(roomBlocks.startDate, to),
        or(isNull(roomBlocks.endDate), gt(roomBlocks.endDate, from)),
      ),
    );

  const lineRows = await tx
    .select({ line: bookingRooms, status: bookings.status })
    .from(bookingRooms)
    .innerJoin(bookings, eq(bookings.id, bookingRooms.bookingId))
    .where(
      and(
        eq(bookingRooms.propertyId, propertyId),
        eq(bookingRooms.holdsInventory, true),
        lt(bookingRooms.checkIn, to),
        gt(bookingRooms.checkOut, from),
      ),
    );

  const availability = await createGetAvailability(availabilityLoader(tx))(propertyId, from, to);
  const prices = new Map<string, number>();
  for (const row of availability) {
    for (const day of row.days) prices.set(`${row.roomTypeId}|${day.date}`, day.price);
  }
  const baseRates = new Map(
    (
      await tx
        .select({ id: roomTypes.id, base: roomTypes.baseRatePaisa })
        .from(roomTypes)
        .where(eq(roomTypes.propertyId, propertyId))
    ).map((t) => [t.id, t.base]),
  );

  const boardRooms: BoardRoom[] = roomRows.map((r) => ({
    id: r.id,
    number: r.number,
    roomTypeId: r.roomTypeId,
    isActive: r.isActive && r.typeActive,
    floor: r.floor,
    features: r.features,
    status: r.status,
  }));

  return {
    today,
    from,
    to,
    rooms: boardRooms,
    blocks,
    lines: lineRows.map(({ line, status }) => toBookingLine(line, status)),
    availability,
    priceFor: (roomTypeId, date) =>
      prices.get(`${roomTypeId}|${date}`) ?? baseRates.get(roomTypeId) ?? 0,
  };
};

/** A window around one or more stays, wide enough to score neighbouring gaps. */
export const windowAround = (stays: { checkIn: IsoDate; checkOut: IsoDate }[]) => {
  const from = stays.map((s) => s.checkIn).sort()[0]!;
  const to = stays
    .map((s) => s.checkOut)
    .sort()
    .at(-1)!;
  return { from: addDays(from, -NEIGHBOUR_NIGHTS), to: addDays(to, NEIGHBOUR_NIGHTS) };
};

export const appendEvent = (
  tx: Tx,
  event: {
    tenantId: string;
    propertyId: string;
    topic: string;
    entityId: string;
    version?: number | null;
    actorUserId?: string | null;
  },
) => tx.insert(propertyEvents).values(event);

/** Room ids in `roomIds` that belong to the property (others are refused before any write). */
export const roomsOfProperty = async (tx: Tx, propertyId: string, roomIds: string[]) =>
  roomIds.length === 0
    ? []
    : tx
        .select({ id: rooms.id, roomTypeId: rooms.roomTypeId })
        .from(rooms)
        .where(and(eq(rooms.propertyId, propertyId), inArray(rooms.id, roomIds)));
