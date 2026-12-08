import { eachDate, isWithin, type IsoDate } from "../rates/dates";
import type { RoomBlockInput } from "../rates/types";
import { HOLDS_INVENTORY, type BoardContext, type BookingLine } from "./types";

/** Two half-open stays overlap when each starts before the other ends. */
export const staysOverlap = (
  a: { checkIn: IsoDate; checkOut: IsoDate },
  b: { checkIn: IsoDate; checkOut: IsoDate },
): boolean => a.checkIn < b.checkOut && b.checkIn < a.checkOut;

const blockOverlaps = (block: RoomBlockInput, checkIn: IsoDate, checkOut: IsoDate): boolean =>
  block.startDate < checkOut && (block.endDate === null || checkIn < block.endDate);

export const isRoomBlocked = (
  roomId: string,
  checkIn: IsoDate,
  checkOut: IsoDate,
  blocks: RoomBlockInput[],
): boolean =>
  blocks.some((block) => block.roomId === roomId && blockOverlaps(block, checkIn, checkOut));

/** Lines other than `excludeId` that still hold inventory. */
export const activeLines = (lines: BookingLine[], excludeId?: string): BookingLine[] =>
  lines.filter((line) => line.id !== excludeId && HOLDS_INVENTORY.has(line.bookingStatus));

/** The first other line that sits in `roomId` during the stay, if any. */
export const findRoomConflict = (
  roomId: string,
  stay: { checkIn: IsoDate; checkOut: IsoDate },
  lines: BookingLine[],
  excludeId?: string,
): BookingLine | undefined =>
  activeLines(lines, excludeId).find((line) => line.roomId === roomId && staysOverlap(line, stay));

/**
 * Nights in the stay where the room type has no sellable room left once
 * every other line (assigned or in the "No room" lane) is counted.
 */
export const nightsWithoutInventory = (
  roomTypeId: string,
  stay: { checkIn: IsoDate; checkOut: IsoDate },
  context: Pick<BoardContext, "rooms" | "blocks" | "lines">,
  excludeId?: string,
): IsoDate[] => {
  const rooms = context.rooms.filter((room) => room.isActive && room.roomTypeId === roomTypeId);
  const others = activeLines(context.lines, excludeId).filter(
    (line) => line.roomTypeId === roomTypeId,
  );
  return eachDate(stay.checkIn, stay.checkOut).filter((date) => {
    const sellable = rooms.filter(
      (room) =>
        !context.blocks.some(
          (block) => block.roomId === room.id && isWithin(date, block.startDate, block.endDate),
        ),
    ).length;
    const held = others.filter((line) => isWithin(date, line.checkIn, line.checkOut)).length;
    return held >= sellable;
  });
};
