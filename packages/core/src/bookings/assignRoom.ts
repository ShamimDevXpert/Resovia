import { diffDays, type IsoDate } from "../rates/dates";
import { activeLines, findRoomConflict, isRoomBlocked } from "./inventory";
import type { BoardContext, BoardRoom, BookingLine } from "./types";

export type GuestPreference = {
  roomIds?: string[];
  floor?: number;
  features?: string[];
};

export type AssignmentReason =
  | "fits_gap_before"
  | "fits_gap_after"
  | "leaves_orphan_night"
  | "ready_now"
  | "needs_cleaning"
  | "still_occupied"
  | "preferred_room"
  | "preferred_floor"
  | "preferred_feature";

export type RoomCandidate = {
  roomId: string;
  score: number;
  reasons: AssignmentReason[];
};

/** Weights, highest first: fitting the gap matters most, then readiness, then preference. */
export const ASSIGNMENT_WEIGHTS = {
  gapClosed: 40,
  orphanGap: -25,
  readyClean: 30,
  readyDirty: 10,
  readyOccupied: 0,
  preferredRoom: 25,
  preferredFloor: 10,
  preferredFeature: 5,
} as const;

/** Gaps of one or two nights between stays are hard to sell. */
const ORPHAN_MAX_NIGHTS = 2;

type Stay = { checkIn: IsoDate; checkOut: IsoDate };

const gapScore = (
  room: BoardRoom,
  stay: Stay,
  lines: BookingLine[],
): { score: number; reasons: AssignmentReason[] } => {
  const inRoom = lines.filter((line) => line.roomId === room.id);
  const before = inRoom
    .filter((line) => line.checkOut <= stay.checkIn)
    .reduce<IsoDate | null>(
      (latest, line) => (latest && latest > line.checkOut ? latest : line.checkOut),
      null,
    );
  const after = inRoom
    .filter((line) => line.checkIn >= stay.checkOut)
    .reduce<IsoDate | null>(
      (earliest, line) => (earliest && earliest < line.checkIn ? earliest : line.checkIn),
      null,
    );

  let score = 0;
  const reasons: AssignmentReason[] = [];
  const scoreSide = (gap: number | null, closed: AssignmentReason) => {
    if (gap === null) return;
    if (gap === 0) {
      score += ASSIGNMENT_WEIGHTS.gapClosed;
      reasons.push(closed);
    } else if (gap <= ORPHAN_MAX_NIGHTS) {
      score += ASSIGNMENT_WEIGHTS.orphanGap;
      if (!reasons.includes("leaves_orphan_night")) reasons.push("leaves_orphan_night");
    }
  };
  scoreSide(before === null ? null : diffDays(before, stay.checkIn), "fits_gap_before");
  scoreSide(after === null ? null : diffDays(stay.checkOut, after), "fits_gap_after");
  return { score, reasons };
};

/** Readiness only separates rooms for a same-day arrival; future arrivals will be cleaned in time. */
const readinessScore = (room: BoardRoom, stay: Stay, today: IsoDate) => {
  if (stay.checkIn > today)
    return { score: ASSIGNMENT_WEIGHTS.readyClean, reasons: [] as AssignmentReason[] };
  if (room.status === "vacant_clean")
    return { score: ASSIGNMENT_WEIGHTS.readyClean, reasons: ["ready_now" as const] };
  if (room.status === "vacant_dirty")
    return { score: ASSIGNMENT_WEIGHTS.readyDirty, reasons: ["needs_cleaning" as const] };
  return { score: ASSIGNMENT_WEIGHTS.readyOccupied, reasons: ["still_occupied" as const] };
};

const preferenceScore = (room: BoardRoom, preference: GuestPreference | undefined) => {
  let score = 0;
  const reasons: AssignmentReason[] = [];
  if (!preference) return { score, reasons };
  if (preference.roomIds?.includes(room.id)) {
    score += ASSIGNMENT_WEIGHTS.preferredRoom;
    reasons.push("preferred_room");
  }
  if (preference.floor !== undefined && room.floor === preference.floor) {
    score += ASSIGNMENT_WEIGHTS.preferredFloor;
    reasons.push("preferred_floor");
  }
  const matched = (preference.features ?? []).filter((feature) => room.features.includes(feature));
  if (matched.length > 0) {
    score += matched.length * ASSIGNMENT_WEIGHTS.preferredFeature;
    reasons.push("preferred_feature");
  }
  return { score, reasons };
};

const byRoomNumber = (a: string, b: string): number =>
  a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

/**
 * Ranks every free room of the line's type, best first. A room is a
 * candidate only if it is active, not out of order and not taken for any
 * night of the stay. Ties break on room number so the answer is stable.
 */
export const rankRooms = (
  line: Pick<BookingLine, "id" | "roomTypeId" | "checkIn" | "checkOut">,
  context: BoardContext,
  preference?: GuestPreference,
): RoomCandidate[] => {
  const others = activeLines(context.lines, line.id);
  return context.rooms
    .filter(
      (room) =>
        room.isActive &&
        room.roomTypeId === line.roomTypeId &&
        !isRoomBlocked(room.id, line.checkIn, line.checkOut, context.blocks) &&
        !findRoomConflict(room.id, line, others),
    )
    .map((room) => {
      const parts = [
        gapScore(room, line, others),
        readinessScore(room, line, context.today),
        preferenceScore(room, preference),
      ];
      return {
        room,
        candidate: {
          roomId: room.id,
          score: parts.reduce((total, part) => total + part.score, 0),
          reasons: parts.flatMap((part) => part.reasons),
        },
      };
    })
    .sort(
      (a, b) => b.candidate.score - a.candidate.score || byRoomNumber(a.room.number, b.room.number),
    )
    .map(({ candidate }) => candidate);
};

/** The best room for one line, or null when none of its type is free. */
export const assignRoom = (
  line: Pick<BookingLine, "id" | "roomTypeId" | "checkIn" | "checkOut">,
  context: BoardContext,
  preference?: GuestPreference,
): RoomCandidate | null => rankRooms(line, context, preference)[0] ?? null;

/**
 * Assigns every "No room" line in one pass: earliest arrival first, then
 * longest stay, so long stays are not squeezed out by short ones. Each pick
 * is added to the board before the next line is scored.
 */
export const assignAll = (
  context: BoardContext,
  preferences: Record<string, GuestPreference> = {},
): { assigned: Array<{ lineId: string; roomId: string }>; unassigned: string[] } => {
  const lines = context.lines.map((line) => ({ ...line }));
  const queue = activeLines(lines)
    .filter((line) => line.roomId === null)
    .sort(
      (a, b) =>
        a.checkIn.localeCompare(b.checkIn) ||
        diffDays(b.checkIn, b.checkOut) - diffDays(a.checkIn, a.checkOut) ||
        a.id.localeCompare(b.id),
    );

  const assigned: Array<{ lineId: string; roomId: string }> = [];
  const unassigned: string[] = [];
  for (const line of queue) {
    const best = assignRoom(line, { ...context, lines }, preferences[line.bookingId]);
    if (!best) {
      unassigned.push(line.id);
      continue;
    }
    line.roomId = best.roomId;
    assigned.push({ lineId: line.id, roomId: best.roomId });
  }
  return { assigned, unassigned };
};
