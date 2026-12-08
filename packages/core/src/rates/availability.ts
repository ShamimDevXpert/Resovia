import { diffDays, eachDate, isIsoDate, isWithin, type IsoDate } from "./dates";
import { resolvePrice } from "./pricing";
import type {
  AvailabilityDay,
  AvailabilityInput,
  RateOverrideInput,
  RoomTypeAvailability,
} from "./types";

export const MAX_AVAILABILITY_NIGHTS = 400;

export class AvailabilityRangeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AvailabilityRangeError";
  }
}

const assertRange = (from: IsoDate, to: IsoDate): void => {
  if (!isIsoDate(from) || !isIsoDate(to)) {
    throw new AvailabilityRangeError("from and to must be YYYY-MM-DD dates");
  }
  const nights = diffDays(from, to);
  if (nights < 1) throw new AvailabilityRangeError("to must be after from");
  if (nights > MAX_AVAILABILITY_NIGHTS) {
    throw new AvailabilityRangeError(`range is limited to ${MAX_AVAILABILITY_NIGHTS} nights`);
  }
};

/**
 * Pure availability and price grid: one row per active room type, one cell per
 * night in [from, to). Loads nothing; the caller passes every row it needs.
 *
 * - total:   active rooms of the type
 * - blocked: those rooms with an out-of-order block covering the night
 * - booked:  rooms held by bookings covering the night
 * - free:    total − blocked − booked, never below zero (excess shows as oversold)
 * - price:   override → seasonal → weekend → base
 * - closed:  set by a rate override for that type and night
 */
export const computeAvailability = (input: AvailabilityInput): RoomTypeAvailability[] => {
  assertRange(input.from, input.to);
  const dates = eachDate(input.from, input.to);

  const overrideIndex = new Map<string, RateOverrideInput>();
  for (const override of input.overrides) {
    overrideIndex.set(`${override.roomTypeId}|${override.date}`, override);
  }

  return input.roomTypes
    .filter((roomType) => roomType.isActive)
    .map((roomType) => {
      const roomIds = new Set(
        input.rooms
          .filter((room) => room.isActive && room.roomTypeId === roomType.id)
          .map((room) => room.id),
      );
      const blocks = input.blocks.filter((block) => roomIds.has(block.roomId));
      const bookings = input.bookings.filter((booking) => booking.roomTypeId === roomType.id);

      const days = dates.map((date): AvailabilityDay => {
        const total = roomIds.size;
        // A room with two overlapping blocks is still one blocked room.
        const blockedRooms = new Set(
          blocks
            .filter((block) => isWithin(date, block.startDate, block.endDate))
            .map((block) => block.roomId),
        );
        const blocked = blockedRooms.size;
        const booked = bookings
          .filter((booking) => isWithin(date, booking.checkIn, booking.checkOut))
          .reduce((sum, booking) => sum + (booking.quantity ?? 1), 0);
        const free = Math.max(0, total - blocked - booked);
        const oversold = Math.max(0, blocked + booked - total);

        const override = overrideIndex.get(`${roomType.id}|${date}`);
        const { price, priceSource } = resolvePrice(date, {
          baseRate: roomType.baseRate,
          roomTypeId: roomType.id,
          weekendDays: input.weekendDays,
          ratePlans: input.ratePlans,
          override,
        });

        return {
          date,
          total,
          blocked,
          booked,
          free,
          oversold,
          price,
          priceSource,
          closed: override?.closed ?? false,
          minStay: Math.max(1, override?.minStay ?? 1),
        };
      });

      return { roomTypeId: roomType.id, roomTypeName: roomType.name, days };
    });
};

/**
 * Everything computeAvailability needs for one property, minus the range.
 * packages/db implements this inside withTenant, so RLS scopes every read.
 */
export type AvailabilityLoader = (
  propertyId: string,
  from: IsoDate,
  to: IsoDate,
) => Promise<Omit<AvailabilityInput, "from" | "to">>;

/** Binds a loader once; callers then use getAvailability(propertyId, from, to). */
export const createGetAvailability =
  (load: AvailabilityLoader) =>
  async (propertyId: string, from: IsoDate, to: IsoDate): Promise<RoomTypeAvailability[]> => {
    assertRange(from, to);
    const data = await load(propertyId, from, to);
    return computeAvailability({ ...data, from, to });
  };
