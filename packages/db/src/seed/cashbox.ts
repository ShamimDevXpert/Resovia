import { closeCheck, type CashCategory, type DenominationCount } from "@resovia/core/cashbox";
import { addDays } from "@resovia/core/rates";
import { and, eq } from "drizzle-orm";
import { businessDate } from "../bookings/context";
import type { Tx } from "../client";
import { hashPin } from "../cashbox/pin";
import { totalsForSessions } from "../cashbox/totals";
import { setupCashboxes } from "../cashbox/writes";
import * as s from "../schema/index";

/** Demo approval PIN for the owner and the manager. Dev and demo databases only. */
export const DEMO_APPROVAL_PIN = "2580";

type Move = [category: CashCategory, taka: number, note: string | null];
const IN: CashCategory[] = [
  "room_payment",
  "other_services",
  "restaurant_sales",
  "handover_in",
  "float_top_up",
  "other_in",
];

/**
 * Azure Bay's drawers: two closed days of history, then today open at the front
 * desk (float ৳5,000) and at Ocean Table (float ৳2,000), with the day's movements.
 * Room payments here stand in for the Payments module until it posts its own.
 */
export async function seedCashbox(
  tx: Tx,
  opts: {
    tenantId: string;
    propertyId: string;
    frontDeskUserId: string;
    managerUserId: string;
    ownerUserId: string;
    cashierUserId: string;
    now?: Date;
  },
) {
  const now = opts.now ?? new Date();
  const actor = { tenantId: opts.tenantId, userId: opts.frontDeskUserId };
  await setupCashboxes(tx, opts.propertyId, actor);
  const boxes = await tx
    .select()
    .from(s.cashboxes)
    .where(eq(s.cashboxes.propertyId, opts.propertyId));
  const frontDesk = boxes.find((b) => b.kind === "front_desk")!;
  const outlet = boxes.find((b) => b.kind === "restaurant");

  const pinHash = await hashPin(DEMO_APPROVAL_PIN);
  for (const userId of [opts.ownerUserId, opts.managerUserId]) {
    await tx.insert(s.approvalPins).values({ tenantId: opts.tenantId, userId, pinHash });
  }

  const today = businessDate("Asia/Dhaka", now);
  /** A wall-clock time on a Dhaka business date (UTC+6, no daylight saving), never in the future. */
  const at = (date: string, hhmm: string) => {
    const t = new Date(`${date}T${hhmm}:00+06:00`);
    return t > now ? new Date(now.getTime() - 60_000) : t;
  };

  const day = async (
    boxId: string,
    date: string,
    open: string,
    floatTaka: number,
    moves: [string, ...Move][],
    close?: { at: string; count: DenominationCount; note?: string; approvedBy?: string },
  ) => {
    const [session] = await tx
      .insert(s.cashboxSessions)
      .values({
        tenantId: opts.tenantId,
        propertyId: opts.propertyId,
        cashboxId: boxId,
        businessDate: date,
        openingFloatPaisa: floatTaka * 100,
        openedBy: opts.frontDeskUserId,
        openedAt: at(date, open),
      })
      .returning();
    for (const [time, category, taka, note] of moves) {
      await tx.insert(s.cashboxEntries).values({
        tenantId: opts.tenantId,
        propertyId: opts.propertyId,
        cashboxId: boxId,
        sessionId: session!.id,
        direction: IN.includes(category) ? "in" : "out",
        category,
        amountPaisa: taka * 100,
        note,
        createdBy: category === "restaurant_sales" ? opts.cashierUserId : opts.frontDeskUserId,
        createdAt: at(date, time),
      });
    }
    if (!close) return session!;
    const totals = await totalsForSessions(tx, [session!]);
    const check = closeCheck(close.count, totals.get(session!.id)!.expectedPaisa, 50_000);
    await tx
      .update(s.cashboxSessions)
      .set({
        status: "closed",
        closedBy: opts.frontDeskUserId,
        closedAt: at(date, close.at),
        expectedPaisa: check.expectedPaisa,
        countedPaisa: check.countedPaisa,
        variancePaisa: check.variancePaisa,
        denominations: close.count,
        closeNote: close.note ?? null,
        approvedBy: check.needsApproval ? (close.approvedBy ?? opts.managerUserId) : null,
      })
      .where(
        and(eq(s.cashboxSessions.id, session!.id), eq(s.cashboxSessions.tenantId, opts.tenantId)),
      );
    return session!;
  };

  // Two days ago: balanced. Yesterday: ৳700 short, approved by the manager.
  await day(
    frontDesk.id,
    addDays(today, -2),
    "08:00",
    5000,
    [
      ["10:15", "room_payment", 9500, "BK-0007 balance"],
      ["13:40", "other_services", 1200, "Laundry"],
      ["17:05", "petty_expense", 600, "Printer paper"],
    ],
    { at: "22:10", count: { "1000": 15, "100": 1 } },
  );
  await day(
    frontDesk.id,
    addDays(today, -1),
    "08:05",
    5000,
    [
      ["09:30", "room_payment", 14000, "Walk-in, 2 nights"],
      ["15:20", "supplier_payment", 1800, "Fish market"],
      ["18:45", "bank_deposit", 10000, "Evening deposit"],
    ],
    {
      at: "22:30",
      count: { "1000": 6, "500": 1 },
      note: "Change for an early check-out not written down. Rahim to recheck the register.",
    },
  );

  await day(frontDesk.id, today, "08:02", 5000, [
    ["09:10", "room_payment", 12000, "BK-0003 deposit"],
    ["11:25", "other_services", 2500, "Airport pickup"],
    ["12:40", "petty_expense", 850, "Cleaning supplies"],
    ["14:05", "room_payment", 6200, "BK-0005 balance"],
    ["16:30", "owner_withdrawal", 500, null],
  ]);
  if (outlet) {
    await day(outlet.id, today, "07:00", 2000, [
      ["09:45", "restaurant_sales", 1650, "Breakfast walk-ins"],
      ["13:30", "restaurant_sales", 2285, "Lunch"],
    ]);
  }
}
