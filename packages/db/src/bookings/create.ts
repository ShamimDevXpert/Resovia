import {
  assignRoom,
  findRoomConflict,
  formatBookingCode,
  isRoomBlocked,
  nightsWithoutInventory,
  type BookingLine,
  type BookingSource,
  type GuestPreference,
} from "@resovia/core/bookings";
import {
  bestDiscount,
  checkPromoCode,
  diffDays,
  eachDate,
  isIsoDate,
  type AppliedDiscount,
  type IsoDate,
} from "@resovia/core/rates";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Tx } from "../client";
import {
  bookingCounters,
  bookingRooms,
  bookings,
  guests,
  type payments,
  type GuestPreferences,
} from "../schema/bookings";
import { discounts, promoCodes, rooms, roomTypes } from "../schema/rooms";
import {
  appendEvent,
  loadBoardContext,
  lockRoomTypes,
  propertyToday,
  windowAround,
} from "./context";
import { BookingError, isDoubleBooking, ROOM_UNAVAILABLE_MESSAGE } from "./errors";
import { writeFolioPayment } from "../folios/payments";

export const MAX_STAY_NIGHTS = 180;

export type NewGuest = {
  fullName: string;
  phone?: string | null;
  email?: string | null;
  nationality?: string | null;
  preferences?: GuestPreferences;
};

export type NewBookingRoom = {
  roomTypeId: string;
  /** A room id, null for the "No room" lane, or "auto" to let the assignment pick. */
  roomId: string | null | "auto";
  checkIn: IsoDate;
  checkOut: IsoDate;
  adults?: number;
  children?: number;
  /** A hand-set price per night makes the line a deal price. */
  nightlyRates?: number[];
};

export type NewBooking = {
  propertyId: string;
  guest: { id: string } | NewGuest;
  source: BookingSource;
  /** Walk-ins may start checked in. */
  status?: "tentative" | "confirmed" | "checked_in";
  adults?: number;
  children?: number;
  notes?: string | null;
  rooms: NewBookingRoom[];
  promoCode?: string | null;
  depositDue?: number;
  deposit?: {
    amount: number;
    method: (typeof payments.$inferInsert)["method"];
    reference?: string | null;
  } | null;
};

export type CreatedBooking = { id: string; code: string; version: number; total: number };

const nextBookingCode = async (tx: Tx, tenantId: string, propertyId: string) => {
  const [row] = await tx
    .insert(bookingCounters)
    .values({ tenantId, propertyId, lastValue: 1 })
    .onConflictDoUpdate({
      target: [bookingCounters.tenantId, bookingCounters.propertyId],
      set: { lastValue: sql`${bookingCounters.lastValue} + 1` },
    })
    .returning({ value: bookingCounters.lastValue });
  return formatBookingCode(row!.value);
};

const validateRooms = (rooms: NewBookingRoom[], today: IsoDate, allowToday: boolean) => {
  if (rooms.length === 0) throw new BookingError("invalid_request", "Add at least one room.");
  for (const room of rooms) {
    if (!isIsoDate(room.checkIn) || !isIsoDate(room.checkOut) || room.checkOut <= room.checkIn) {
      throw new BookingError("invalid_request", "Departure must be after arrival.");
    }
    if (room.checkIn < today || (!allowToday && room.checkIn < today)) {
      throw new BookingError("invalid_request", "Arrival cannot be in the past.");
    }
    if (diffDays(room.checkIn, room.checkOut) > MAX_STAY_NIGHTS) {
      throw new BookingError("invalid_request", `A stay is limited to ${MAX_STAY_NIGHTS} nights.`);
    }
    if (room.nightlyRates && room.nightlyRates.length !== diffDays(room.checkIn, room.checkOut)) {
      throw new BookingError("invalid_request", "Give one price for each night.");
    }
  }
};

const resolveDiscount = async (
  tx: Tx,
  propertyId: string,
  stay: { roomTypeId: string; checkIn: IsoDate; checkOut: IsoDate; subtotal: number },
  code: string | null | undefined,
): Promise<{ applied: AppliedDiscount | null; promoId: string | null }> => {
  const discountRows = await tx
    .select()
    .from(discounts)
    .where(eq(discounts.propertyId, propertyId));
  const discountInputs = discountRows.map((d) => ({
    id: d.id,
    name: d.name,
    type: d.type,
    value: d.value,
    roomTypeIds: d.roomTypeIds,
    validFrom: d.validFrom,
    validTo: d.validTo,
    minNights: d.minNights,
    maxDiscount: d.maxDiscountPaisa,
    autoApply: d.autoApply,
    isActive: d.isActive,
  }));
  let promo;
  let promoRows: (typeof promoCodes.$inferSelect)[] = [];
  if (code && code.trim()) {
    promoRows = await tx
      .select()
      .from(promoCodes)
      .where(
        and(
          eq(promoCodes.propertyId, propertyId),
          sql`lower(${promoCodes.code}) = lower(${code.trim()})`,
        ),
      )
      .for("update");
    promo = checkPromoCode(code, stay, promoRows, discountInputs);
    if (!promo.ok) {
      throw new BookingError("promo_invalid", "This promo code cannot be used for this stay.", {
        reason: promo.reason,
      });
    }
  }
  const applied = bestDiscount(stay, discountInputs, promo);
  const promoId =
    applied?.source === "promo"
      ? (promoRows.find((p) => p.discountId === applied.discountId)?.id ?? null)
      : null;
  return { applied, promoId };
};

/**
 * Creates a booking with its rooms, deposit and live event in the caller's
 * withTenant transaction. Inventory for each room type is locked first, so two
 * people booking the last room are served one after the other: the second sees
 * the room gone and gets `room_unavailable` / `no_availability`.
 */
export const createBooking = async (
  tx: Tx,
  input: NewBooking,
  ctx: { tenantId: string; userId: string; now?: Date },
): Promise<CreatedBooking> => {
  const today = await propertyToday(tx, input.propertyId, ctx.now);
  validateRooms(input.rooms, today, true);

  const typeRows = await tx
    .select({ id: roomTypes.id, isActive: roomTypes.isActive })
    .from(roomTypes)
    .where(eq(roomTypes.propertyId, input.propertyId));
  const activeTypes = new Set(typeRows.filter((t) => t.isActive).map((t) => t.id));
  for (const room of input.rooms) {
    if (!activeTypes.has(room.roomTypeId))
      throw new BookingError("invalid_request", "Unknown room type.");
  }

  await lockRoomTypes(
    tx,
    input.propertyId,
    input.rooms.map((r) => r.roomTypeId),
  );
  const window = windowAround(input.rooms);
  const board = await loadBoardContext(tx, input.propertyId, window.from, window.to, today);

  let guestId: string;
  let preference: GuestPreference | undefined;
  if ("id" in input.guest) {
    const [g] = await tx.select().from(guests).where(eq(guests.id, input.guest.id));
    if (!g) throw new BookingError("not_found", "Guest not found.");
    guestId = g.id;
    preference = g.preferences;
  } else {
    const [g] = await tx
      .insert(guests)
      .values({
        tenantId: ctx.tenantId,
        fullName: input.guest.fullName.trim(),
        phone: input.guest.phone ?? null,
        email: input.guest.email ?? null,
        nationality: input.guest.nationality ?? null,
        preferences: input.guest.preferences ?? {},
      })
      .returning();
    guestId = g!.id;
    preference = g!.preferences;
  }

  // Place each room in turn, counting the rooms already placed by this booking.
  const placed: (BookingLine & { adults: number; children: number })[] = [];
  for (const [index, room] of input.rooms.entries()) {
    const stay = { checkIn: room.checkIn, checkOut: room.checkOut };
    const lines = [...board.lines, ...placed];
    const typeDays = board.availability.find((a) => a.roomTypeId === room.roomTypeId)?.days ?? [];
    const nights = eachDate(room.checkIn, room.checkOut);
    const closed = typeDays.filter((d) => nights.includes(d.date) && d.closed).map((d) => d.date);
    if (closed.length > 0) {
      throw new BookingError("dates_closed", "Those dates are closed for sale.", {
        nights: closed,
      });
    }
    const minStay = typeDays.find((d) => d.date === room.checkIn)?.minStay ?? 1;
    if (nights.length < minStay) {
      throw new BookingError(
        "min_stay",
        `Stays arriving that day need at least ${minStay} nights.`,
        {
          minStay,
        },
      );
    }
    const short = nightsWithoutInventory(room.roomTypeId, stay, { ...board, lines });
    if (short.length > 0) {
      throw new BookingError("no_availability", "No room of this type is free for those dates.", {
        nights: short,
      });
    }

    let roomId: string | null = null;
    if (room.roomId === "auto") {
      const pick = assignRoom(
        { id: `new-${index}`, roomTypeId: room.roomTypeId, ...stay },
        { ...board, lines },
        preference,
      );
      roomId = pick?.roomId ?? null;
    } else if (room.roomId) {
      const target = board.rooms.find((r) => r.id === room.roomId);
      if (!target || target.roomTypeId !== room.roomTypeId || !target.isActive) {
        throw new BookingError("invalid_request", "That room is not a room of the chosen type.");
      }
      if (isRoomBlocked(target.id, stay.checkIn, stay.checkOut, board.blocks)) {
        throw new BookingError(
          "room_unavailable",
          "That room is out of order for part of the stay.",
        );
      }
      if (findRoomConflict(target.id, stay, lines)) {
        throw new BookingError("room_unavailable", ROOM_UNAVAILABLE_MESSAGE);
      }
      roomId = target.id;
    }

    const quoted = nights.map((date) => board.priceFor(room.roomTypeId, date));
    placed.push({
      id: `new-${index}`,
      bookingId: "new",
      bookingStatus: input.status ?? "confirmed",
      roomTypeId: room.roomTypeId,
      roomId,
      ...stay,
      nightlyRates: room.nightlyRates ?? quoted,
      priceMode: room.nightlyRates ? "deal" : "quoted",
      adults: room.adults ?? 1,
      children: room.children ?? 0,
    });
  }

  if (input.status === "checked_in") {
    if (placed.some((p) => p.checkIn !== today)) {
      throw new BookingError("invalid_request", "Only stays arriving today can be checked in.");
    }
    if (placed.some((p) => p.roomId === null)) {
      throw new BookingError("invalid_request", "Choose a room for every guest before check-in.");
    }
  }

  const subtotal = placed.reduce((sum, p) => sum + p.nightlyRates.reduce((a, b) => a + b, 0), 0);
  const first = placed[0]!;
  const { applied, promoId } = await resolveDiscount(
    tx,
    input.propertyId,
    { roomTypeId: first.roomTypeId, checkIn: first.checkIn, checkOut: first.checkOut, subtotal },
    input.promoCode,
  );
  const discountPaisa = applied?.amount ?? 0;
  const total = subtotal - discountPaisa;

  const code = await nextBookingCode(tx, ctx.tenantId, input.propertyId);
  const checkIn = placed.map((p) => p.checkIn).sort()[0]!;
  const checkOut = placed
    .map((p) => p.checkOut)
    .sort()
    .at(-1)!;
  const [booking] = await tx
    .insert(bookings)
    .values({
      tenantId: ctx.tenantId,
      propertyId: input.propertyId,
      code,
      guestId,
      source: input.source,
      status: input.status ?? "confirmed",
      checkIn,
      checkOut,
      adults: input.adults ?? placed.reduce((sum, p) => sum + p.adults, 0),
      children: input.children ?? placed.reduce((sum, p) => sum + p.children, 0),
      discountId: applied?.discountId ?? null,
      promoCodeId: promoId,
      discountPaisa,
      depositDuePaisa: input.depositDue ?? 0,
      totalPaisa: total,
      notes: input.notes ?? null,
      checkedInAt: input.status === "checked_in" ? new Date() : null,
      createdBy: ctx.userId,
    })
    .returning();

  try {
    await tx.insert(bookingRooms).values(
      placed.map((p) => ({
        tenantId: ctx.tenantId,
        propertyId: input.propertyId,
        bookingId: booking!.id,
        roomTypeId: p.roomTypeId,
        roomId: p.roomId,
        checkIn: p.checkIn,
        checkOut: p.checkOut,
        nightlyRates: p.nightlyRates,
        priceMode: p.priceMode,
        adults: p.adults,
        children: p.children,
      })),
    );
  } catch (err) {
    if (isDoubleBooking(err)) throw new BookingError("room_unavailable", ROOM_UNAVAILABLE_MESSAGE);
    throw err;
  }

  if (input.status === "checked_in") {
    await tx
      .update(rooms)
      .set({ status: "occupied", updatedAt: new Date() })
      .where(
        inArray(
          rooms.id,
          placed.map((p) => p.roomId!),
        ),
      );
  }
  if (promoId) {
    await tx
      .update(promoCodes)
      .set({ usedCount: sql`${promoCodes.usedCount} + 1` })
      .where(eq(promoCodes.id, promoId));
  }
  if (input.deposit && input.deposit.amount > 0) {
    // 0005: deposits go through the folio writer (receipt number, cashbox rule for cash).
    await writeFolioPayment(
      tx,
      {
        propertyId: input.propertyId,
        bookingId: booking!.id,
        method: input.deposit.method,
        amount: input.deposit.amount,
        reference: input.deposit.reference ?? null,
        isDeposit: true,
      },
      ctx,
    );
  }
  await appendEvent(tx, {
    tenantId: ctx.tenantId,
    propertyId: input.propertyId,
    topic: "booking.created",
    entityId: booking!.id,
    version: booking!.version,
    actorUserId: ctx.userId,
  });

  return { id: booking!.id, code, version: booking!.version, total };
};
