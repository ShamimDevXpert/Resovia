import { createCheckoutTask } from "../housekeeping/tasks";
import {
  canUseRoomForCheckIn,
  checkOutGuard,
  earlyCheckIn,
  effectiveLines,
  lateCheckOut,
  roomNightCharges,
  type ChargeInput,
  type FolioTotals,
} from "@resovia/core/folio";
import { addDays } from "@resovia/core/rates";
import { and, eq, inArray } from "drizzle-orm";
import type { Tx } from "../client";
import { appendEvent } from "../bookings/context";
import { BookingError, isDoubleBooking, ROOM_UNAVAILABLE_MESSAGE } from "../bookings/errors";
import { changeBookingStatus } from "../bookings/status";
import { bookingRooms, bookings, guests } from "../schema/bookings";
import { folios, invoices } from "../schema/folios";
import { rooms } from "../schema/rooms";
import {
  ensureFolio,
  loadBillingSettings,
  nextDocumentNumber,
  postCharges,
  readFolio,
  type Ctx,
} from "./context";
import { recordFolioPayment, type NewPayment } from "./payments";
import { mealChargePending, mealPlanChargeFor, recordMealCharge } from "../operations/meals";

type FeeChoice = {
  /** Charge the fee the policy computes (default true when it applies). */
  apply?: boolean;
  /** A different amount (manager override); 0 waives it. */
  amount?: number | null;
};

export type CheckInInput = {
  propertyId: string;
  bookingId: string;
  expectedVersion: number;
  /** Room per stay line. Lines left out keep their room. Same room type only. */
  rooms?: { lineId: string; roomId: string }[];
  /** Lets a not-ready (dirty) room be used. The API checks the permission. */
  managerOverride?: boolean;
  idDocument: { kind: "nid" | "passport" | "visa" | "driving_licence" | "other"; number: string };
  earlyFee?: FeeChoice;
  payment?: Omit<NewPayment, "propertyId" | "bookingId"> | null;
};

const lockBooking = async (
  tx: Tx,
  propertyId: string,
  bookingId: string,
  expectedVersion: number,
) => {
  const [booking] = await tx
    .select()
    .from(bookings)
    .where(and(eq(bookings.id, bookingId), eq(bookings.propertyId, propertyId)))
    .for("update");
  if (!booking) throw new BookingError("not_found", "Booking not found.");
  if (booking.version !== expectedVersion) {
    throw new BookingError(
      "stale_version",
      "Someone else changed this booking. It has been reloaded.",
      {
        version: booking.version,
      },
    );
  }
  return booking;
};

const feeAmountChosen = (computed: number, choice: FeeChoice | undefined, canOverride: boolean) => {
  if (choice?.apply === false || choice?.amount != null) {
    if (!canOverride) {
      throw new BookingError("forbidden", "Only a manager can waive or change this fee.");
    }
    if (choice.apply === false) return 0;
    if (!Number.isInteger(choice.amount) || choice.amount! < 0) {
      throw new BookingError("invalid_request", "Enter a fee of zero or more.");
    }
    return choice.amount!;
  }
  return computed;
};

/**
 * Check-in in one transaction: rooms, ID, room-night charges and discount on
 * the folio, early check-in fee, status flip (via Bookings' changeBookingStatus,
 * which also marks the rooms occupied) and an optional first payment.
 */
export const checkIn = async (tx: Tx, input: CheckInInput, ctx: Ctx) => {
  const now = ctx.now ?? new Date();
  const booking = await lockBooking(tx, input.propertyId, input.bookingId, input.expectedVersion);
  if (booking.status === "tentative") {
    throw new BookingError("transition_refused", "Confirm the booking before check-in.");
  }
  if (booking.status !== "confirmed") {
    throw new BookingError(
      "transition_refused",
      `A ${booking.status.replace("_", " ")} booking cannot be checked in.`,
    );
  }
  const settings = await loadBillingSettings(tx, input.propertyId);
  let lines = await tx.select().from(bookingRooms).where(eq(bookingRooms.bookingId, booking.id));

  // 1. Rooms.
  const chosen = input.rooms ?? [];
  if (chosen.length > 0) {
    const roomRows = await tx
      .select()
      .from(rooms)
      .where(
        and(
          eq(rooms.propertyId, input.propertyId),
          inArray(
            rooms.id,
            chosen.map((c) => c.roomId),
          ),
        ),
      );
    for (const pick of chosen) {
      const line = lines.find((l) => l.id === pick.lineId);
      const room = roomRows.find((r) => r.id === pick.roomId);
      if (!line)
        throw new BookingError("invalid_request", "That stay line is not on this booking.");
      if (!room) throw new BookingError("not_found", "Room not found.");
      if (room.roomTypeId !== line.roomTypeId) {
        throw new BookingError(
          "invalid_request",
          "Pick a room of the booked type, or move the booking first.",
        );
      }
    }
  }
  const finalRoomIds = lines.map((l) => chosen.find((c) => c.lineId === l.id)?.roomId ?? l.roomId);
  const assigned = finalRoomIds.filter((id): id is string => id !== null);
  const assignedRooms = assigned.length
    ? await tx.select().from(rooms).where(inArray(rooms.id, assigned))
    : [];
  for (const room of assignedRooms) {
    const ok = canUseRoomForCheckIn(room, input.managerOverride ?? false);
    if (!ok.ok) {
      throw new BookingError(
        ok.reason === "not_ready" ? "room_not_ready" : "room_unavailable",
        ok.reason === "not_ready"
          ? `Room ${room.number} is not ready. A manager can override.`
          : `Room ${room.number} is occupied or out of order.`,
        { roomId: room.id },
      );
    }
  }
  try {
    for (const pick of chosen) {
      await tx
        .update(bookingRooms)
        .set({ roomId: pick.roomId, updatedAt: now })
        .where(eq(bookingRooms.id, pick.lineId));
    }
  } catch (err) {
    if (isDoubleBooking(err)) throw new BookingError("room_unavailable", ROOM_UNAVAILABLE_MESSAGE);
    throw err;
  }
  lines = await tx.select().from(bookingRooms).where(eq(bookingRooms.bookingId, booking.id));

  // 2. ID on the guest record.
  const idNumber = input.idDocument.number.trim().toUpperCase();
  if (!/^[A-Z0-9-]{4,30}$/.test(idNumber)) {
    throw new BookingError("invalid_request", "Enter the ID number (4 to 30 letters or digits).");
  }
  await tx
    .update(guests)
    .set({ idKind: input.idDocument.kind, idNumber, updatedAt: now })
    .where(eq(guests.id, booking.guestId));

  // 3. Folio: room nights, discount, early fee.
  const folio = await ensureFolio(tx, ctx, input.propertyId, booking.id);
  if (folio.status !== "open") throw new BookingError("folio_closed", "This folio is closed.");
  const existing = await readFolio(tx, booking.id, settings.roundingUnit);
  const charges: (ChargeInput & { bookingRoomId?: string })[] = [];
  const roomNumber = new Map(
    (
      await tx
        .select({ id: rooms.id, number: rooms.number })
        .from(rooms)
        .where(eq(rooms.propertyId, input.propertyId))
    ).map((r) => [r.id, r.number]),
  );
  const alreadyPosted = new Set(
    effectiveLines(existing.lines)
      .filter((l) => l.kind === "room")
      .map((l) => existing.lineRows.find((r) => r.id === l.id)?.bookingRoomId),
  );
  for (const line of lines) {
    if (alreadyPosted.has(line.id)) continue;
    for (const c of roomNightCharges({
      roomLabel: (line.roomId && roomNumber.get(line.roomId)) || "-",
      checkIn: line.checkIn,
      nightlyRates: line.nightlyRates,
      addDays,
    })) {
      charges.push({ ...c, bookingRoomId: line.id });
    }
  }
  if (booking.discountPaisa > 0 && !existing.lines.some((l) => l.kind === "discount")) {
    charges.push({
      kind: "discount",
      description: "Booking discount",
      amount: -booking.discountPaisa,
      serviceCharge: true,
      vat: true,
    });
  }
  const first = [...lines].sort((a, b) => a.checkIn.localeCompare(b.checkIn))[0];
  const early = earlyCheckIn({
    now,
    timeZone: settings.timeZone,
    arrival: booking.checkIn,
    policy: settings.policy,
    firstNightRate: first?.nightlyRates[0] ?? 0,
  });
  let earlyFee = 0;
  if (early.early) {
    earlyFee = feeAmountChosen(early.fee, input.earlyFee, input.managerOverride ?? false);
    if (earlyFee > 0) {
      charges.push({
        kind: "early_check_in",
        description: `Early check-in (before ${settings.policy.checkInTime})`,
        amount: earlyFee,
        serviceCharge: true,
        vat: true,
      });
    }
  }
  // Meal plan (0012): the whole stay, unless it is included in the room rate.
  const meal = (await mealChargePending(tx, booking.id))
    ? await mealPlanChargeFor(tx, booking)
    : null;
  if (meal) charges.push(meal.charge);
  const posted = await postCharges(tx, ctx, folio, charges, settings.rates);
  if (meal) {
    const line = posted.find(
      (l) => l.kind === "extra" && l.description === meal.charge.description,
    );
    if (line)
      await recordMealCharge(tx, ctx, {
        propertyId: input.propertyId,
        bookingId: booking.id,
        mealPlanId: meal.planId,
        folioLineId: line.id,
      });
  }

  // 4. Status flip and room state (Bookings' rules: arrival day, every line has a room).
  const flipped = await changeBookingStatus(
    tx,
    {
      propertyId: input.propertyId,
      bookingId: booking.id,
      status: "checked_in",
      expectedVersion: input.expectedVersion,
    },
    ctx,
  );

  // 5. Optional payment.
  let paymentId: string | null = null;
  let version = flipped.version;
  if (input.payment && input.payment.amount > 0) {
    const payment = await recordFolioPayment(
      tx,
      { ...input.payment, propertyId: input.propertyId, bookingId: booking.id },
      ctx,
    );
    paymentId = payment.id;
    version = payment.version;
  }

  const after = await readFolio(tx, booking.id, settings.roundingUnit);
  return {
    version,
    folioId: folio.id,
    earlyFee,
    paymentId,
    totals: after.totals,
  };
};

export type CheckOutInput = {
  propertyId: string;
  bookingId: string;
  expectedVersion: number;
  lateFee?: FeeChoice;
  managerOverride?: boolean;
  billToCompany?: { name: string; address?: string | null; taxId?: string | null } | null;
};

/** Pure preview of what check-out would post and whether it is allowed, for the panel. */
export const previewCheckOut = async (
  tx: Tx,
  input: { propertyId: string; bookingId: string },
  ctx: Ctx,
) => {
  const now = ctx.now ?? new Date();
  const [booking] = await tx
    .select()
    .from(bookings)
    .where(and(eq(bookings.id, input.bookingId), eq(bookings.propertyId, input.propertyId)));
  if (!booking) throw new BookingError("not_found", "Booking not found.");
  const settings = await loadBillingSettings(tx, input.propertyId);
  const lines = await tx.select().from(bookingRooms).where(eq(bookingRooms.bookingId, booking.id));
  const last = [...lines].sort((a, b) => b.checkOut.localeCompare(a.checkOut))[0];
  const late = lateCheckOut({
    now,
    timeZone: settings.timeZone,
    departure: booking.checkOut,
    policy: settings.policy,
    lastNightRate: last?.nightlyRates.at(-1) ?? 0,
  });
  const folio = await readFolio(tx, booking.id, settings.roundingUnit);
  return { booking, settings, late, folio };
};

/**
 * Check-out: optional late fee, settle check (balance must be zero unless the
 * bill goes to a company), invoice with a number and a frozen snapshot, status
 * flip (rooms become vacant dirty) and a housekeeping request per room on the
 * property feed. The Housekeeping module turns those into tasks.
 */
export const checkOut = async (tx: Tx, input: CheckOutInput, ctx: Ctx) => {
  const booking = await lockBooking(tx, input.propertyId, input.bookingId, input.expectedVersion);
  if (booking.status !== "checked_in") {
    throw new BookingError("transition_refused", "Only a checked-in booking can be checked out.");
  }
  const { settings, late } = await previewCheckOut(tx, input, ctx);
  const folio = await ensureFolio(tx, ctx, input.propertyId, booking.id);
  if (folio.status !== "open") throw new BookingError("folio_closed", "This folio is closed.");

  let lateFee = 0;
  if (late.late) {
    lateFee = feeAmountChosen(late.fee, input.lateFee, input.managerOverride ?? false);
    if (lateFee > 0) {
      await postCharges(
        tx,
        ctx,
        folio,
        [
          {
            kind: "late_check_out",
            description: `Late check-out (after ${settings.policy.checkOutTime})`,
            amount: lateFee,
            serviceCharge: true,
            vat: true,
          },
        ],
        settings.rates,
      );
    }
  }

  const company =
    input.billToCompany ?? (folio.billToCompany ? { name: folio.companyName! } : null);
  const current = await readFolio(tx, booking.id, settings.roundingUnit);
  const guard = checkOutGuard({ balance: current.totals.balance, billToCompany: company !== null });
  if (!guard.ok) {
    throw new BookingError(
      guard.reason,
      guard.reason === "balance_due"
        ? "Collect the balance, or bill it to a company, before check-out."
        : "The guest has paid more than the bill. Refund the difference before check-out.",
      { amount: guard.amount },
    );
  }

  const now = new Date();
  const status = guard.receivable > 0 ? ("billed_to_company" as const) : ("settled" as const);
  await tx
    .update(folios)
    .set({
      status,
      ...(input.billToCompany
        ? {
            billToCompany: true,
            companyName: input.billToCompany.name.trim(),
            companyAddress: input.billToCompany.address ?? null,
            companyTaxId: input.billToCompany.taxId ?? null,
          }
        : {}),
      closedAt: now,
      closedBy: ctx.userId,
      version: folio.version + 1,
      updatedAt: now,
    })
    .where(eq(folios.id, folio.id));

  const invoice = await issueInvoice(tx, ctx, {
    propertyId: input.propertyId,
    bookingId: booking.id,
    folioId: folio.id,
    totals: current.totals,
  });

  const flipped = await changeBookingStatus(
    tx,
    {
      propertyId: input.propertyId,
      bookingId: booking.id,
      status: "checked_out",
      expectedVersion: input.expectedVersion,
    },
    ctx,
  );

  // Housekeeping seam: one request per room on the live feed.
  const roomIds = (
    await tx
      .select({ roomId: bookingRooms.roomId })
      .from(bookingRooms)
      .where(eq(bookingRooms.bookingId, booking.id))
  )
    .map((r) => r.roomId)
    .filter((id): id is string => id !== null);
  for (const roomId of new Set(roomIds)) {
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      propertyId: input.propertyId,
      topic: "housekeeping.task_requested",
      entityId: roomId,
      actorUserId: ctx.userId,
    });
    // The checkout cleaning task, in the same transaction as the check-out.
    await createCheckoutTask(tx, ctx, {
      propertyId: input.propertyId,
      roomId,
      bookingId: booking.id,
    });
  }

  return {
    version: flipped.version,
    invoiceId: invoice.id,
    invoiceNumber: invoice.number,
    lateFee,
    receivable: guard.receivable,
    folioStatus: status,
  };
};

const issueInvoice = async (
  tx: Tx,
  ctx: Ctx,
  input: { propertyId: string; bookingId: string; folioId: string; totals: FolioTotals },
) => {
  const number = await nextDocumentNumber(tx, ctx, input.propertyId, "invoice");
  const view = await buildInvoiceView(tx, input.propertyId, input.bookingId);
  const [row] = await tx
    .insert(invoices)
    .values({
      tenantId: ctx.tenantId,
      propertyId: input.propertyId,
      folioId: input.folioId,
      number,
      snapshot: { ...view, number },
      totalPaisa: input.totals.total,
      balancePaisa: input.totals.balance,
      issuedBy: ctx.userId,
    })
    .returning();
  return row!;
};

/**
 * Everything an invoice shows: property, guest, company, stay, effective lines
 * (reversed pairs dropped), tax lines, rounding line, payments and balance.
 * Used live for the pro-forma and frozen into invoices.snapshot at check-out.
 */
export const buildInvoiceView = async (tx: Tx, propertyId: string, bookingId: string) => {
  const settings = await loadBillingSettings(tx, propertyId);
  const [row] = await tx
    .select({ booking: bookings, guest: guests })
    .from(bookings)
    .innerJoin(guests, eq(guests.id, bookings.guestId))
    .where(and(eq(bookings.id, bookingId), eq(bookings.propertyId, propertyId)));
  if (!row) throw new BookingError("not_found", "Booking not found.");
  const f = await readFolio(tx, bookingId, settings.roundingUnit);
  const lines = effectiveLines(f.lines);
  return {
    property: settings.property,
    rates: settings.rates,
    booking: {
      id: row.booking.id,
      code: row.booking.code,
      checkIn: row.booking.checkIn,
      checkOut: row.booking.checkOut,
      checkedInAt: row.booking.checkedInAt?.toISOString() ?? null,
      checkedOutAt: row.booking.checkedOutAt?.toISOString() ?? null,
    },
    guest: { fullName: row.guest.fullName, phone: row.guest.phone, email: row.guest.email },
    company: f.folio?.billToCompany
      ? { name: f.folio.companyName, address: f.folio.companyAddress, taxId: f.folio.companyTaxId }
      : null,
    lines: lines.map((l) => ({
      kind: l.kind,
      description: l.description,
      serviceDate: l.serviceDate,
      amount: l.amount,
    })),
    payments: f.paymentRows.map((p) => ({
      method: p.method,
      amount: p.amountPaisa,
      receiptNo: p.receiptNo,
      receivedAt: p.receivedAt.toISOString(),
    })),
    totals: f.totals,
  };
};

export type InvoiceView = Awaited<ReturnType<typeof buildInvoiceView>> & { number?: string };

/** The issued invoice if there is one, else a live pro-forma. */
export const getInvoice = async (tx: Tx, propertyId: string, bookingId: string) => {
  const [folio] = await tx.select().from(folios).where(eq(folios.bookingId, bookingId));
  if (folio) {
    const [issued] = await tx.select().from(invoices).where(eq(invoices.folioId, folio.id));
    if (issued) {
      return {
        issued: true as const,
        number: issued.number,
        issuedAt: issued.issuedAt.toISOString(),
        view: issued.snapshot as InvoiceView,
      };
    }
  }
  return {
    issued: false as const,
    number: null,
    issuedAt: null,
    view: await buildInvoiceView(tx, propertyId, bookingId),
  };
};

/** Bill to company before check-out (shown on the pro-forma; allows check-out with a balance). */
export const setBillTo = async (
  tx: Tx,
  input: {
    propertyId: string;
    bookingId: string;
    company: { name: string; address?: string | null; taxId?: string | null } | null;
  },
  ctx: Ctx,
) => {
  const folio = await ensureFolio(tx, ctx, input.propertyId, input.bookingId);
  if (folio.status !== "open") throw new BookingError("folio_closed", "This folio is closed.");
  if (input.company && input.company.name.trim().length === 0) {
    throw new BookingError("invalid_request", "Enter the company name.");
  }
  await tx
    .update(folios)
    .set({
      billToCompany: input.company !== null,
      companyName: input.company?.name.trim() ?? null,
      companyAddress: input.company?.address ?? null,
      companyTaxId: input.company?.taxId ?? null,
      version: folio.version + 1,
      updatedAt: new Date(),
    })
    .where(eq(folios.id, folio.id));
};
