import type { BriefNumbers } from "@resovia/core/ai";
import { stockLevel } from "@resovia/core/inventory";
import { and, eq, sql } from "drizzle-orm";
import type { Db, Tx } from "../client";
import { listCashboxes } from "../cashbox/queries";
import { totalsForSessions } from "../cashbox/totals";
import { getDashboard } from "../dashboard/index";
import { aiBriefs } from "../schema/ai";
import { getAttendanceDay } from "../staff/attendance";
import { n, rows } from "./common";

/**
 * The numbers behind the daily brief, for the property's open business date.
 * Everything is read with the dashboard's own queries so the two always agree;
 * each member later sees only the parts their role allows (core briefFor).
 */
export const buildBriefNumbers = async (
  tx: Tx,
  input: { tenantId: string; propertyId: string; userId: string; now?: Date },
): Promise<BriefNumbers> => {
  const pid = input.propertyId;
  const dash = await getDashboard(tx, {
    propertyId: pid,
    sections: { hotel: true, restaurant: false, money: true, inventory: false },
    now: input.now,
  });
  const today = dash.businessDate;
  const hotel = dash.hotel;
  const notReady = dash.priorities.find((p) => p.kind === "arrivals_room_not_ready")?.count ?? 0;

  const stock = rows<{
    name: string;
    unit: string;
    on_hand_milli: string;
    reorder_level_milli: string | null;
  }>(
    await tx.execute(sql`
      select name, unit, on_hand_milli, reorder_level_milli from stock_items
      where property_id = ${pid} and is_active and reorder_level_milli is not null
        and on_hand_milli <= reorder_level_milli
      order by on_hand_milli::numeric / nullif(reorder_level_milli, 0) nulls first, name
      limit 20`),
  )
    .map((r) => ({
      name: r.name,
      unit: r.unit,
      onHandMilli: n(r.on_hand_milli),
      reorderMilli: r.reorder_level_milli === null ? null : n(r.reorder_level_milli),
    }))
    .filter((i) => stockLevel(i.onHandMilli, i.reorderMilli) !== "ok");

  let attendance: BriefNumbers["attendance"];
  try {
    const day = await getAttendanceDay(
      tx,
      {
        tenantId: input.tenantId,
        userId: input.userId,
        canApprove: false,
        canPayroll: false,
        isOwner: false,
        fullHrFeature: false,
      },
      pid,
    );
    attendance = {
      scheduled: day.summary.active,
      present: day.summary.present,
      late: day.rows.filter((r) => r.remarks.some((x) => x.kind === "late")).length,
      absent: day.summary.absent,
      onLeave: day.summary.leave,
    };
  } catch {
    attendance = { scheduled: 0, present: 0, late: 0, absent: 0, onLeave: 0 };
  }

  const boxes = await listCashboxes(tx, pid);
  const open = boxes.filter((b) => b.session).map((b) => b.session!);
  const totals = await totalsForSessions(
    tx,
    open.map((s) => ({ id: s.id, openingFloatPaisa: s.floatPaisa })),
  );
  let cashIn = 0;
  let cashOut = 0;
  for (const t of totals.values()) {
    cashIn += t.cashInPaisa;
    cashOut += t.cashOutPaisa;
  }
  const [exp] = rows<{ total: string }>(
    await tx.execute(sql`
      select coalesce(sum(amount_paisa), 0) as total from expenses
      where property_id = ${pid} and expense_date = ${today}::date and status = 'posted'`),
  );

  return {
    propertyName: dash.propertyName,
    businessDate: today,
    arrivals: hotel
      ? { expected: hotel.arrivals.expected, done: hotel.arrivals.done, notReady }
      : null,
    departures: hotel ? { expected: hotel.departures.expected, done: hotel.departures.done } : null,
    rooms: hotel
      ? {
          dirty: hotel.rooms.dirty,
          outOfOrder: hotel.rooms.outOfOrder,
          total: hotel.rooms.total,
          occupied: hotel.rooms.occupied,
        }
      : null,
    lowStock: { count: stock.length, items: stock },
    attendance,
    money: {
      paymentsPaisa: dash.money?.paymentsTodayPaisa ?? 0,
      cashInPaisa: cashIn,
      cashOutPaisa: cashOut,
      expectedCashPaisa: open.reduce((s, x) => s + x.expectedPaisa, 0),
      openDrawers: open.length,
      expensesPaisa: n(exp?.total),
    },
  };
};

/** Build and store today's brief (replacing an earlier build of the same date). */
export const saveBrief = async (
  tx: Tx,
  input: { tenantId: string; propertyId: string; userId: string; builtBy: string; now?: Date },
) => {
  const numbers = await buildBriefNumbers(tx, input);
  const [row] = await tx
    .insert(aiBriefs)
    .values({
      tenantId: input.tenantId,
      propertyId: input.propertyId,
      businessDate: numbers.businessDate,
      numbers,
      builtBy: input.builtBy,
    })
    .onConflictDoUpdate({
      target: [aiBriefs.tenantId, aiBriefs.propertyId, aiBriefs.businessDate],
      set: { numbers, builtAt: sql`now()`, builtBy: input.builtBy },
    })
    .returning();
  return row!;
};

/** The stored brief for a date, or null. */
export const getBrief = async (tx: Tx, propertyId: string, businessDate: string) => {
  const [row] = await tx
    .select()
    .from(aiBriefs)
    .where(and(eq(aiBriefs.propertyId, propertyId), eq(aiBriefs.businessDate, businessDate)));
  return row ?? null;
};

/** Properties whose brief for the open business date is missing (all tenants). */
export const briefsDue = async (tx: Tx | Db) =>
  rows<{ tenant_id: string; property_id: string }>(
    await tx.execute(sql`select tenant_id, property_id from app.ai_briefs_due()`),
  ).map((r) => ({ tenantId: r.tenant_id, propertyId: r.property_id }));
