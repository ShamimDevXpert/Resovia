import type { BookingStatus } from "@resovia/core/bookings";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { Tx } from "../client";
import { bookingRooms, bookings, payments } from "../schema/bookings";
import { rooms } from "../schema/rooms";
import { appendEvent, propertyToday } from "./context";
import { onBookingCancelled, onBookingConfirmed } from "../marketplace/commission";
import { BookingError } from "./errors";

type Ctx = { tenantId: string; userId: string; now?: Date };

/** Allowed status changes. Anything else is refused. */
const TRANSITIONS: Record<BookingStatus, BookingStatus[]> = {
  tentative: ["confirmed", "cancelled"],
  confirmed: ["tentative", "checked_in", "cancelled", "no_show"],
  checked_in: ["checked_out"],
  checked_out: [],
  cancelled: [],
  no_show: [],
};

const HOLDS = new Set<BookingStatus>(["tentative", "confirmed", "checked_in"]);

export const changeBookingStatus = async (
  tx: Tx,
  input: { propertyId: string; bookingId: string; status: BookingStatus; expectedVersion: number },
  ctx: Ctx,
) => {
  const [booking] = await tx
    .select()
    .from(bookings)
    .where(and(eq(bookings.id, input.bookingId), eq(bookings.propertyId, input.propertyId)))
    .for("update");
  if (!booking) throw new BookingError("not_found", "Booking not found.");
  if (booking.version !== input.expectedVersion) {
    throw new BookingError(
      "stale_version",
      "Someone else changed this booking. It has been reloaded.",
      {
        version: booking.version,
      },
    );
  }
  if (!TRANSITIONS[booking.status].includes(input.status)) {
    throw new BookingError(
      "transition_refused",
      `A ${booking.status.replace("_", " ")} booking cannot become ${input.status.replace("_", " ")}.`,
    );
  }

  if (input.status === "checked_in") {
    const today = await propertyToday(tx, input.propertyId, ctx.now);
    if (booking.checkIn > today) {
      throw new BookingError("transition_refused", "Guests can check in from the arrival day.");
    }
    const [noRoom] = await tx
      .select({ id: bookingRooms.id })
      .from(bookingRooms)
      .where(and(eq(bookingRooms.bookingId, booking.id), isNull(bookingRooms.roomId)));
    if (noRoom)
      throw new BookingError(
        "transition_refused",
        "Choose a room for every guest before check-in.",
      );
  }

  const now = new Date();
  const [updated] = await tx
    .update(bookings)
    .set({
      status: input.status,
      version: sql`${bookings.version} + 1`,
      updatedAt: now,
      ...(input.status === "checked_in" ? { checkedInAt: now } : {}),
      ...(input.status === "checked_out" ? { checkedOutAt: now } : {}),
      ...(input.status === "cancelled" ? { cancelledAt: now } : {}),
    })
    .where(eq(bookings.id, booking.id))
    .returning();

  if (HOLDS.has(booking.status) !== HOLDS.has(input.status)) {
    await tx
      .update(bookingRooms)
      .set({ holdsInventory: HOLDS.has(input.status), updatedAt: now })
      .where(eq(bookingRooms.bookingId, booking.id));
  }

  // Front-desk room state follows the stay.
  const roomIds = sql`(select room_id from booking_rooms where booking_id = ${booking.id} and room_id is not null)`;
  if (input.status === "checked_in") {
    await tx
      .update(rooms)
      .set({ status: "occupied", updatedAt: now })
      .where(sql`${rooms.id} in ${roomIds}`);
  } else if (input.status === "checked_out") {
    await tx
      .update(rooms)
      .set({ status: "vacant_dirty", housekeepingStatus: "dirty", updatedAt: now })
      .where(sql`${rooms.id} in ${roomIds}`);
  }

  // 0015: a cancelled marketplace booking closes its payment hold and reverses its commission.
  if (input.status === "cancelled") await onBookingCancelled(tx, ctx, booking.id, now);
  if (input.status === "confirmed" && booking.status === "tentative") {
    await onBookingConfirmed(tx, ctx, booking.id, now);
  }

  await appendEvent(tx, {
    tenantId: ctx.tenantId,
    propertyId: input.propertyId,
    topic: `booking.${input.status}`,
    entityId: booking.id,
    version: updated!.version,
    actorUserId: ctx.userId,
  });
  return {
    before: { status: booking.status },
    after: { status: input.status },
    version: updated!.version,
  };
};

export const recordPayment = async (
  tx: Tx,
  input: {
    propertyId: string;
    bookingId: string;
    amount: number;
    method: (typeof payments.$inferInsert)["method"];
    reference?: string | null;
    isDeposit?: boolean;
  },
  ctx: Ctx,
) => {
  if (!Number.isInteger(input.amount) || input.amount === 0) {
    throw new BookingError("invalid_request", "Enter an amount.");
  }
  const [booking] = await tx
    .select({ id: bookings.id })
    .from(bookings)
    .where(and(eq(bookings.id, input.bookingId), eq(bookings.propertyId, input.propertyId)));
  if (!booking) throw new BookingError("not_found", "Booking not found.");
  const [payment] = await tx
    .insert(payments)
    .values({
      tenantId: ctx.tenantId,
      propertyId: input.propertyId,
      bookingId: booking.id,
      method: input.method,
      amountPaisa: input.amount,
      reference: input.reference ?? null,
      isDeposit: input.isDeposit ?? false,
      receivedBy: ctx.userId,
    })
    .returning();
  const [bumped] = await tx
    .update(bookings)
    .set({ version: sql`${bookings.version} + 1`, updatedAt: new Date() })
    .where(eq(bookings.id, booking.id))
    .returning({ version: bookings.version });
  await appendEvent(tx, {
    tenantId: ctx.tenantId,
    propertyId: input.propertyId,
    topic: "booking.paid",
    entityId: booking.id,
    version: bumped!.version,
    actorUserId: ctx.userId,
  });
  return payment!;
};
