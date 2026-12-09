import { addDays, isIsoDate } from "@resovia/core/rates";
import type { ChargeInput } from "@resovia/core/folio";
import {
  DEFAULT_MEAL_PLANS,
  mealCounts,
  mealPlanCharge,
  mealPlanLineDescription,
  type MEALS,
  type MealStay,
} from "@resovia/core/meals";
import { and, asc, desc, eq, gte, inArray, isNotNull, lte, sql } from "drizzle-orm";
import type { Tx } from "../client";
import { appendEvent } from "../bookings/context";
import { addFolioCharge, reverseFolioLine } from "../folios/payments";
import { bookingRooms, bookings, guests } from "../schema/bookings";
import { folioLines } from "../schema/folios";
import { bookingMealCharges, mealPlans } from "../schema/operations";
import { rooms } from "../schema/rooms";
import {
  asOpsError,
  checkVersion,
  constraintOf,
  OpsError,
  propertyDay,
  type OpsActor,
} from "./common";

/* ---------- plans ---------- */

const planView = (p: typeof mealPlans.$inferSelect) => ({
  id: p.id,
  code: p.code,
  name: p.name,
  nameBn: p.nameBn,
  breakfast: p.breakfast,
  lunch: p.lunch,
  dinner: p.dinner,
  priceAdultPaisa: p.priceAdultPaisa,
  priceChildPaisa: p.priceChildPaisa,
  /** Included in the room rate: nothing is posted to the folio. */
  included: p.priceAdultPaisa === 0 && p.priceChildPaisa === 0,
  isActive: p.isActive,
  version: p.version,
});
export type MealPlanView = ReturnType<typeof planView>;

/** Room only, bed & breakfast, half and full board, added the first time a property looks. */
export const ensureMealPlans = async (tx: Tx, actor: OpsActor, propertyId: string) => {
  const [any] = await tx
    .select({ id: mealPlans.id })
    .from(mealPlans)
    .where(eq(mealPlans.propertyId, propertyId))
    .limit(1);
  if (any) return;
  await tx
    .insert(mealPlans)
    .values(
      DEFAULT_MEAL_PLANS.map((p, i) => ({
        tenantId: actor.tenantId,
        propertyId,
        code: p.code,
        name: p.name.en,
        nameBn: p.name.bn,
        breakfast: p.breakfast,
        lunch: p.lunch,
        dinner: p.dinner,
        sort: i,
      })),
    )
    .onConflictDoNothing();
};

export const listMealPlans = async (tx: Tx, actor: OpsActor, propertyId: string) => {
  await ensureMealPlans(tx, actor, propertyId);
  const rows = await tx
    .select()
    .from(mealPlans)
    .where(eq(mealPlans.propertyId, propertyId))
    .orderBy(desc(mealPlans.isActive), asc(mealPlans.sort), asc(mealPlans.code));
  return rows.map(planView);
};

export type MealPlanInput = {
  code?: string;
  name?: string;
  nameBn?: string | null;
  breakfast?: boolean;
  lunch?: boolean;
  dinner?: boolean;
  priceAdultPaisa?: number;
  priceChildPaisa?: number;
  isActive?: boolean;
};

const checkPlan = (input: MealPlanInput) => {
  if (input.code !== undefined && !/^[A-Z0-9]{1,6}$/.test(input.code))
    throw new OpsError("invalid_request", "A code is 1 to 6 capital letters or digits.");
  for (const p of [input.priceAdultPaisa, input.priceChildPaisa])
    if (p !== undefined && (!Number.isSafeInteger(p) || p < 0))
      throw new OpsError("invalid_request", "Prices cannot be negative.");
};

const duplicateCode = (err: unknown): never => {
  if (constraintOf(err) === "meal_plans_code_uq")
    throw new OpsError("duplicate", "There is already a plan with that code.");
  throw err;
};

export const createMealPlan = async (
  tx: Tx,
  actor: OpsActor,
  input: MealPlanInput & { propertyId: string; code: string; name: string },
) => {
  checkPlan(input);
  await ensureMealPlans(tx, actor, input.propertyId);
  try {
    const [row] = await tx
      .insert(mealPlans)
      .values({
        tenantId: actor.tenantId,
        propertyId: input.propertyId,
        code: input.code,
        name: input.name.trim(),
        nameBn: input.nameBn?.trim() || null,
        breakfast: input.breakfast ?? false,
        lunch: input.lunch ?? false,
        dinner: input.dinner ?? false,
        priceAdultPaisa: input.priceAdultPaisa ?? 0,
        priceChildPaisa: input.priceChildPaisa ?? 0,
        sort: 100,
      })
      .returning();
    return planView(row!);
  } catch (err) {
    return duplicateCode(err);
  }
};

/** Price changes apply to plans set from now on; charges already posted keep their price. */
export const updateMealPlan = async (
  tx: Tx,
  input: MealPlanInput & { propertyId: string; planId: string; expectedVersion?: number },
) => {
  checkPlan(input);
  const [row] = await tx
    .select()
    .from(mealPlans)
    .where(and(eq(mealPlans.id, input.planId), eq(mealPlans.propertyId, input.propertyId)))
    .for("update");
  if (!row) throw new OpsError("not_found", "Meal plan not found.");
  checkVersion(row, input.expectedVersion);
  try {
    const [updated] = await tx
      .update(mealPlans)
      .set({
        ...(input.code !== undefined && { code: input.code }),
        ...(input.name !== undefined && { name: input.name.trim() }),
        ...(input.nameBn !== undefined && { nameBn: input.nameBn?.trim() || null }),
        ...(input.breakfast !== undefined && { breakfast: input.breakfast }),
        ...(input.lunch !== undefined && { lunch: input.lunch }),
        ...(input.dinner !== undefined && { dinner: input.dinner }),
        ...(input.priceAdultPaisa !== undefined && { priceAdultPaisa: input.priceAdultPaisa }),
        ...(input.priceChildPaisa !== undefined && { priceChildPaisa: input.priceChildPaisa }),
        ...(input.isActive !== undefined && { isActive: input.isActive }),
        version: row.version + 1,
        updatedAt: new Date(),
      })
      .where(eq(mealPlans.id, row.id))
      .returning();
    return planView(updated!);
  } catch (err) {
    return duplicateCode(err);
  }
};

/* ---------- a booking's plan and its folio charge ---------- */

type BookingLike = {
  id: string;
  checkIn: string;
  checkOut: string;
  adults: number;
  children: number;
  mealPlanId: string | null;
};

/**
 * The folio charge a booking's plan makes for the whole stay, or null when
 * there is no plan or it is included in the room rate. Check-in adds it to the
 * charges it posts (see folios/front-desk.ts).
 */
export const mealPlanChargeFor = async (
  tx: Tx,
  booking: BookingLike,
): Promise<{ planId: string; charge: ChargeInput } | null> => {
  if (!booking.mealPlanId) return null;
  const [plan] = await tx.select().from(mealPlans).where(eq(mealPlans.id, booking.mealPlanId));
  if (!plan) return null;
  const { nights, amount } = mealPlanCharge({
    checkIn: booking.checkIn,
    checkOut: booking.checkOut,
    adults: booking.adults,
    children: booking.children,
    priceAdultPaisa: plan.priceAdultPaisa,
    priceChildPaisa: plan.priceChildPaisa,
  });
  if (amount <= 0) return null;
  return {
    planId: plan.id,
    charge: {
      kind: "extra",
      description: mealPlanLineDescription(plan, nights, booking.adults, booking.children),
      amount,
      serviceCharge: true,
      vat: true,
    },
  };
};

/** Meal-plan folio lines on the booking that have not been reversed. */
const liveMealLines = async (tx: Tx, bookingId: string) => {
  const rows = await tx
    .select({ lineId: bookingMealCharges.folioLineId })
    .from(bookingMealCharges)
    .where(eq(bookingMealCharges.bookingId, bookingId));
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.lineId);
  const reversed = await tx
    .select({ id: folioLines.reversesId })
    .from(folioLines)
    .where(inArray(folioLines.reversesId, ids));
  const gone = new Set(reversed.map((r) => r.id));
  return ids.filter((id) => !gone.has(id));
};

/** Records the meal-plan lines check-in posted, so a later change can reverse them. */
export const recordMealCharge = async (
  tx: Tx,
  actor: OpsActor,
  input: { propertyId: string; bookingId: string; mealPlanId: string; folioLineId: string },
) => {
  await tx.insert(bookingMealCharges).values({
    tenantId: actor.tenantId,
    propertyId: input.propertyId,
    bookingId: input.bookingId,
    mealPlanId: input.mealPlanId,
    folioLineId: input.folioLineId,
    createdBy: actor.userId,
  });
};

/** True when check-in should post the plan (none posted yet). */
export const mealChargePending = async (tx: Tx, bookingId: string) =>
  (await liveMealLines(tx, bookingId)).length === 0;

/**
 * Sets (or clears) a booking's meal plan. Before arrival only the plan is
 * stored; check-in posts it. For a guest in house the old plan's charge is
 * reversed and the new plan's charge for the whole stay is posted.
 */
export const setBookingMealPlan = async (
  tx: Tx,
  actor: OpsActor,
  input: {
    propertyId: string;
    bookingId: string;
    mealPlanId: string | null;
    expectedVersion?: number;
  },
) => {
  const [booking] = await tx
    .select()
    .from(bookings)
    .where(and(eq(bookings.id, input.bookingId), eq(bookings.propertyId, input.propertyId)))
    .for("update");
  if (!booking) throw new OpsError("not_found", "Booking not found.");
  checkVersion(booking, input.expectedVersion);
  if (!["tentative", "confirmed", "checked_in"].includes(booking.status))
    throw new OpsError("transition_refused", "The meal plan of a finished booking cannot change.");
  if (input.mealPlanId) {
    const [plan] = await tx
      .select()
      .from(mealPlans)
      .where(and(eq(mealPlans.id, input.mealPlanId), eq(mealPlans.propertyId, input.propertyId)));
    if (!plan) throw new OpsError("not_found", "Meal plan not found.");
    if (!plan.isActive && plan.id !== booking.mealPlanId)
      throw new OpsError("invalid_request", "That plan is archived.");
  }
  const [bumped] = await tx
    .update(bookings)
    .set({ mealPlanId: input.mealPlanId, version: booking.version + 1, updatedAt: new Date() })
    .where(eq(bookings.id, booking.id))
    .returning({ version: bookings.version });
  await appendEvent(tx, {
    tenantId: actor.tenantId,
    propertyId: input.propertyId,
    topic: "booking.updated",
    entityId: booking.id,
    version: bumped!.version,
    actorUserId: actor.userId,
  });

  let postedPaisa = 0;
  if (booking.status === "checked_in") {
    try {
      for (const lineId of await liveMealLines(tx, booking.id)) {
        await reverseFolioLine(
          tx,
          {
            propertyId: input.propertyId,
            bookingId: booking.id,
            lineId,
            reason: "Meal plan changed",
          },
          actor,
        );
      }
      const next = await mealPlanChargeFor(tx, { ...booking, mealPlanId: input.mealPlanId });
      if (next) {
        const line = await addFolioCharge(
          tx,
          {
            propertyId: input.propertyId,
            bookingId: booking.id,
            kind: "extra",
            description: next.charge.description,
            amount: next.charge.amount,
            serviceCharge: next.charge.serviceCharge,
            vat: next.charge.vat,
          },
          actor,
        );
        await recordMealCharge(tx, actor, {
          propertyId: input.propertyId,
          bookingId: booking.id,
          mealPlanId: next.planId,
          folioLineId: line.id,
        });
        postedPaisa = line.totalPaisa;
      }
    } catch (err) {
      asOpsError(err);
    }
  }
  const [after] = await tx
    .select({ version: bookings.version })
    .from(bookings)
    .where(eq(bookings.id, booking.id));
  return {
    bookingId: booking.id,
    mealPlanId: input.mealPlanId,
    postedPaisa,
    version: after!.version,
  };
};

/* ---------- kitchen count ---------- */

const loadStays = async (tx: Tx, propertyId: string, from: string, to: string) => {
  // Breakfast on `from` needs stays that ended on `from`; dinner on `to` needs stays starting on `to`.
  const rows = await tx
    .select({
      bookingId: bookings.id,
      code: bookings.code,
      status: bookings.status,
      checkIn: bookings.checkIn,
      checkOut: bookings.checkOut,
      adults: bookings.adults,
      children: bookings.children,
      guestName: guests.fullName,
      planCode: mealPlans.code,
      breakfast: mealPlans.breakfast,
      lunch: mealPlans.lunch,
      dinner: mealPlans.dinner,
    })
    .from(bookings)
    .innerJoin(guests, eq(guests.id, bookings.guestId))
    .innerJoin(mealPlans, eq(mealPlans.id, bookings.mealPlanId))
    .where(
      and(
        eq(bookings.propertyId, propertyId),
        isNotNull(bookings.mealPlanId),
        inArray(bookings.status, ["confirmed", "checked_in", "checked_out"]),
        lte(bookings.checkIn, to),
        gte(bookings.checkOut, from),
      ),
    );
  const ids = rows.map((r) => r.bookingId);
  const roomRows = ids.length
    ? await tx
        .select({ bookingId: bookingRooms.bookingId, number: rooms.number })
        .from(bookingRooms)
        .innerJoin(rooms, eq(rooms.id, bookingRooms.roomId))
        .where(inArray(bookingRooms.bookingId, ids))
    : [];
  const roomsOf = new Map<string, string[]>();
  for (const r of roomRows)
    roomsOf.set(r.bookingId, [...(roomsOf.get(r.bookingId) ?? []), r.number]);
  return rows.map((r): MealStay => ({
    ...r,
    rooms: (roomsOf.get(r.bookingId) ?? []).sort((a, b) =>
      a.localeCompare(b, "en", { numeric: true }),
    ),
  }));
};

/**
 * The kitchen's count for a date (default: the business date): covers per
 * meal with the bookings behind them, plus totals for the next days.
 */
export const getMealCount = async (
  tx: Tx,
  actor: OpsActor,
  input: { propertyId: string; date?: string; days?: number },
) => {
  await ensureMealPlans(tx, actor, input.propertyId);
  const { today } = await propertyDay(tx, input.propertyId, actor.now);
  const date = input.date && isIsoDate(input.date) ? input.date : today;
  const days = Math.min(14, Math.max(1, input.days ?? 7));
  const last = addDays(date, days - 1);
  const stays = await loadStays(tx, input.propertyId, date, last);
  const forecast = Array.from({ length: days }, (_, i) => {
    const d = addDays(date, i);
    const counts = mealCounts(stays, d);
    return {
      date: d,
      ...Object.fromEntries(counts.map((c) => [c.meal, c.total])),
    } as { date: string } & Record<(typeof MEALS)[number], number>;
  });
  // In-house guests on a plan without meals (or no plan), so the kitchen sees the whole house.
  const [house] = (
    await tx.execute(sql`
      select coalesce(sum(b.adults + b.children), 0)::int as guests
      from bookings b
      where b.property_id = ${input.propertyId} and b.status in ('confirmed','checked_in')
        and b.check_in <= ${date}::date and b.check_out > ${date}::date`)
  ).rows as { guests: number }[];
  return {
    date,
    today,
    meals: mealCounts(stays, date),
    forecast,
    guestsStaying: Number(house?.guests ?? 0),
  };
};
