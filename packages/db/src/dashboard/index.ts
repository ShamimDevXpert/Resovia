import { auditWindow, openBusinessDate } from "@resovia/core/night-audit";
import { addDays } from "@resovia/core/rates";
import { datesInclusive, occupancyByDay } from "@resovia/core/reports";
import { sql } from "drizzle-orm";
import type { Tx } from "../client";
import { lowStockCount } from "../operations/inventory";
import { loadAvailability, loadSoldNights, ReportError } from "../reports/index";

/*
 * Dashboard reads. One property, "today" = the open business date (which only
 * moves at night audit), "now" = the property's wall clock.
 */

const rows = <T>(r: unknown): T[] => (r as { rows: T[] }).rows;
const n = (v: unknown) => Number(v ?? 0);

export type DashboardSections = {
  hotel: boolean;
  restaurant: boolean;
  money: boolean;
  /** Inventory is on the plan and the member can read it: low-stock alerts. */
  inventory?: boolean;
};

export type Priority = {
  kind:
    | "audit_failed"
    | "audit_overdue"
    | "stale_cashbox"
    | "overdue_departures"
    | "arrivals_without_room"
    | "arrivals_room_not_ready"
    | "departures_pending"
    | "tentative_soon"
    | "urgent_maintenance"
    | "qr_waiting"
    | "dirty_rooms"
    | "low_stock";
  tone: "danger" | "warning" | "info";
  count: number;
  href: string;
};

const loadProperty = async (tx: Tx, propertyId: string) => {
  const [p] = rows<{
    name: string;
    timezone: string;
    business_date: string | null;
    night_audit_time: string;
  }>(
    await tx.execute(sql`
      select name, timezone, to_char(business_date, 'YYYY-MM-DD') as business_date, night_audit_time
      from properties where id = ${propertyId}`),
  );
  if (!p) throw new ReportError("not_found", "Property not found.");
  return p;
};

export const getDashboard = async (
  tx: Tx,
  input: { propertyId: string; sections: DashboardSections; now?: Date },
) => {
  const now = input.now ?? new Date();
  const p = await loadProperty(tx, input.propertyId);
  const today = openBusinessDate({ businessDate: p.business_date, timeZone: p.timezone, now });
  const hourParts = new Intl.DateTimeFormat("en-GB", {
    timeZone: p.timezone,
    hour: "2-digit",
    hourCycle: "h23",
  }).format(now);
  const localHour = Number(hourParts);
  const pid = input.propertyId;

  const priorities: Priority[] = [];
  const push = (kind: Priority["kind"], tone: Priority["tone"], count: number, href: string) => {
    if (count > 0) priorities.push({ kind, tone, count, href });
  };

  // Night audit health (every property type).
  const [lastRun] = rows<{ status: string; business_date: string }>(
    await tx.execute(sql`
      select status::text, to_char(business_date, 'YYYY-MM-DD') as business_date from night_audit_runs
      where property_id = ${pid} order by business_date desc limit 1`),
  );
  if (lastRun?.status === "failed") push("audit_failed", "danger", 1, "/reports/night-audit");
  const window = auditWindow({
    businessDate: p.business_date,
    timeZone: p.timezone,
    auditTime: p.night_audit_time,
    now: new Date(now.getTime() - 60 * 60_000), // an hour of grace for the scheduler
  });
  if (window.due && lastRun?.status !== "failed" && p.business_date !== null) {
    push("audit_overdue", "warning", 1, "/reports/night-audit");
  }

  let hotel = null;
  if (input.sections.hotel) {
    const [m] = rows<Record<string, number>>(
      await tx.execute(sql`
        select
          count(*) filter (where b.check_in = ${today}::date and b.status in ('tentative','confirmed','checked_in'))::int as arrivals_expected,
          count(*) filter (where b.check_in = ${today}::date and b.status = 'checked_in')::int as arrivals_done,
          count(*) filter (where b.check_out = ${today}::date and b.status in ('checked_in','checked_out'))::int as departures_expected,
          count(*) filter (where b.check_out = ${today}::date and b.status = 'checked_out')::int as departures_done,
          count(*) filter (where b.check_out = ${today}::date and b.status = 'checked_in')::int as departures_pending,
          count(*) filter (where b.check_out < ${today}::date and b.status = 'checked_in')::int as overdue_departures,
          count(*) filter (where b.status = 'tentative' and b.check_in <= ${addDays(today, 2)}::date)::int as tentative_soon,
          count(*) filter (where b.status = 'checked_in' and b.check_out > ${today}::date)::int as in_house_bookings,
          coalesce(sum(b.adults + b.children) filter (where b.status = 'checked_in' and b.check_out > ${today}::date), 0)::int as in_house_guests
        from bookings b
        where b.property_id = ${pid} and b.status in ('tentative','confirmed','checked_in','checked_out')
          and b.check_in <= ${addDays(today, 2)}::date and b.check_out >= ${addDays(today, -60)}::date`),
    );
    const [rooms] = rows<Record<string, number>>(
      await tx.execute(sql`
        select
          count(*) filter (where status = 'occupied')::int as occupied,
          count(*) filter (where status = 'vacant_dirty')::int as dirty,
          count(*) filter (where status = 'vacant_clean')::int as clean,
          count(*) filter (where status = 'out_of_order')::int as out_of_order,
          count(*)::int as total
        from rooms where property_id = ${pid} and is_active`),
    );
    const [arrivalRooms] = rows<Record<string, number>>(
      await tx.execute(sql`
        select
          count(*) filter (where br.room_id is null)::int as without_room,
          count(*) filter (where r.status is not null and r.status <> 'vacant_clean')::int as not_ready
        from booking_rooms br
        join bookings b on b.id = br.booking_id
        left join rooms r on r.id = br.room_id
        where br.property_id = ${pid} and b.check_in = ${today}::date and b.status in ('tentative','confirmed')`),
    );
    const [maint] = rows<{ count: number }>(
      await tx.execute(sql`
        select count(*)::int as count from maintenance_tickets
        where property_id = ${pid} and status in ('open','in_progress') and priority in ('high','urgent')`),
    );
    push("overdue_departures", "danger", n(m?.overdue_departures), "/bookings/table");
    push("arrivals_without_room", "warning", n(arrivalRooms?.without_room), "/bookings/board");
    push("arrivals_room_not_ready", "warning", n(arrivalRooms?.not_ready), "/housekeeping/tasks");
    push("departures_pending", "info", n(m?.departures_pending), "/bookings/table");
    push("tentative_soon", "info", n(m?.tentative_soon), "/bookings/table");
    push("urgent_maintenance", "warning", n(maint?.count), "/housekeeping/maintenance");
    push("dirty_rooms", "info", n(rooms?.dirty), "/housekeeping/tasks");

    const [available, nights] = await Promise.all([
      loadAvailability(tx, pid, today, addDays(today, 6)),
      loadSoldNights(tx, pid, today, addDays(today, 6), today),
    ]);
    const week = occupancyByDay(datesInclusive(today, addDays(today, 6)), available, nights);
    const moves = rows<{ date: string; arrivals: number; departures: number }>(
      await tx.execute(sql`
        select to_char(d::date, 'YYYY-MM-DD') as date,
          (select count(*) from bookings b where b.property_id = ${pid} and b.check_in = d::date
             and b.status in ('tentative','confirmed','checked_in','checked_out'))::int as arrivals,
          (select count(*) from bookings b where b.property_id = ${pid} and b.check_out = d::date
             and b.status in ('confirmed','checked_in','checked_out'))::int as departures
        from generate_series(${today}::date, ${addDays(today, 6)}::date, interval '1 day') d`),
    );
    const tonight = week.days[0]!;

    const arriving = rows<{
      id: string;
      code: string;
      status: string;
      source: string;
      guest: string;
      phone: string | null;
      nights: number;
      adults: number;
      children: number;
      total: string;
      paid: string;
      rooms: string[] | null;
      room_types: string[];
      rooms_ready: boolean;
    }>(
      await tx.execute(sql`
        select b.id, b.code, b.status::text, b.source::text, g.full_name as guest, g.phone,
          (b.check_out - b.check_in)::int as nights, b.adults, b.children, b.total_paisa as total,
          coalesce((select sum(pm.amount_paisa) from payments pm where pm.booking_id = b.id), 0) as paid,
          array_remove(array_agg(r.number order by r.number), null) as rooms,
          array_agg(distinct rt.name) as room_types,
          bool_and(r.status is not distinct from 'vacant_clean' or b.status = 'checked_in') as rooms_ready
        from bookings b
        join guests g on g.id = b.guest_id
        join booking_rooms br on br.booking_id = b.id
        join room_types rt on rt.id = br.room_type_id
        left join rooms r on r.id = br.room_id
        where b.property_id = ${pid} and b.check_in = ${today}::date
          and b.status in ('tentative','confirmed','checked_in')
        group by b.id, g.full_name, g.phone
        order by (b.status = 'checked_in'), b.code
        limit 50`),
    );

    const [createdToday] = rows<{ today: number; week: number }>(
      await tx.execute(sql`
        select
          count(*) filter (where (created_at at time zone ${p.timezone})::date = ${today}::date)::int as today,
          count(*)::int as week
        from bookings where property_id = ${pid}
          and (created_at at time zone ${p.timezone})::date > ${addDays(today, -7)}::date`),
    );
    const bySource = rows<{ source: string; count: number; value: string }>(
      await tx.execute(sql`
        select source::text, count(*)::int as count, coalesce(sum(total_paisa), 0) as value
        from bookings where property_id = ${pid}
          and (created_at at time zone ${p.timezone})::date > ${addDays(today, -7)}::date
          and status <> 'cancelled'
        group by 1 order by 2 desc`),
    );

    hotel = {
      arrivals: { expected: n(m?.arrivals_expected), done: n(m?.arrivals_done) },
      departures: { expected: n(m?.departures_expected), done: n(m?.departures_done) },
      inHouse: {
        bookings: n(m?.in_house_bookings),
        guests: n(m?.in_house_guests),
        roomsOccupied: n(rooms?.occupied),
      },
      rooms: {
        total: n(rooms?.total),
        clean: n(rooms?.clean),
        dirty: n(rooms?.dirty),
        occupied: n(rooms?.occupied),
        outOfOrder: n(rooms?.out_of_order),
      },
      tonight: {
        sold: tonight.sold,
        available: tonight.available,
        occupancyBps: tonight.occupancyBps,
        roomRevenuePaisa: tonight.revenue,
        adrPaisa: tonight.adrPaisa,
      },
      week: week.days.map((d) => ({
        date: d.date,
        sold: d.sold,
        available: d.available,
        occupancyBps: d.occupancyBps,
        revenuePaisa: d.revenue,
        arrivals: n(moves.find((x) => x.date === d.date)?.arrivals),
        departures: n(moves.find((x) => x.date === d.date)?.departures),
      })),
      arriving: arriving.map((a) => ({
        id: a.id,
        code: a.code,
        status: a.status,
        source: a.source,
        guest: a.guest,
        phone: a.phone,
        nights: n(a.nights),
        adults: n(a.adults),
        children: n(a.children),
        totalPaisa: n(a.total),
        paidPaisa: n(a.paid),
        rooms: a.rooms ?? [],
        roomTypes: a.room_types,
        roomsReady: a.rooms_ready,
      })),
      bookings: {
        createdToday: n(createdToday?.today),
        createdThisWeek: n(createdToday?.week),
        bySource: bySource.map((s) => ({
          source: s.source,
          count: n(s.count),
          valuePaisa: n(s.value),
        })),
        websiteThisWeek: n(bySource.find((s) => s.source === "website")?.count),
      },
    };
  }

  let restaurant = null;
  if (input.sections.restaurant) {
    const outlets = rows<{
      id: string;
      name: string;
      kind: string;
      sales: string;
      orders: number;
      open_orders: number;
      waiting: number;
      top_item: string | null;
    }>(
      await tx.execute(sql`
        select o.id, o.name, o.kind::text,
          coalesce((select sum(po.paid_paisa) from pos_orders po where po.outlet_id = o.id and po.status = 'settled'
            and (po.settled_at at time zone ${p.timezone})::date = ${today}::date), 0) as sales,
          (select count(*) from pos_orders po where po.outlet_id = o.id and po.status = 'settled'
            and (po.settled_at at time zone ${p.timezone})::date = ${today}::date)::int as orders,
          (select count(*) from pos_orders po where po.outlet_id = o.id and po.status = 'open')::int as open_orders,
          (select count(*) from pos_orders po where po.outlet_id = o.id and po.status = 'needs_approval')::int as waiting,
          (select i.name from pos_order_items i join pos_orders po on po.id = i.order_id
            where po.outlet_id = o.id and po.status = 'settled' and i.kds_status <> 'void'
              and (po.settled_at at time zone ${p.timezone})::date = ${today}::date
            group by i.name order by sum(i.quantity) desc, i.name limit 1) as top_item
        from outlets o where o.property_id = ${pid} and o.is_active
        order by o.name`),
    );
    push(
      "qr_waiting",
      "warning",
      outlets.reduce((a, o) => a + n(o.waiting), 0),
      "/restaurant/orders",
    );
    restaurant = {
      outlets: outlets.map((o) => ({
        id: o.id,
        name: o.name,
        kind: o.kind,
        salesPaisa: n(o.sales),
        orders: n(o.orders),
        openOrders: n(o.open_orders),
        waitingApproval: n(o.waiting),
        topItem: o.top_item,
      })),
      salesPaisa: outlets.reduce((a, o) => a + n(o.sales), 0),
      orders: outlets.reduce((a, o) => a + n(o.orders), 0),
    };
  }

  let money = null;
  if (input.sections.money) {
    const [pay] = rows<{ total: string }>(
      await tx.execute(sql`
        select coalesce(sum(amount_paisa), 0) as total from payments
        where property_id = ${pid} and (received_at at time zone ${p.timezone})::date = ${today}::date`),
    );
    const stale = rows<{ count: number }>(
      await tx.execute(sql`
        select count(*)::int as count from cashbox_sessions
        where property_id = ${pid} and status = 'open' and business_date < ${today}::date`),
    );
    push("stale_cashbox", "danger", n(stale[0]?.count), "/cashbox/today");
    money = { paymentsTodayPaisa: n(pay?.total) };
  }

  if (input.sections.inventory) {
    push("low_stock", "warning", await lowStockCount(tx, pid), "/inventory/items?show=low");
  }

  const order: Record<Priority["tone"], number> = { danger: 0, warning: 1, info: 2 };
  priorities.sort((a, b) => order[a.tone] - order[b.tone]);

  return {
    propertyName: p.name,
    timeZone: p.timezone,
    businessDate: today,
    localHour,
    priorities,
    hotel,
    restaurant,
    money,
  };
};
export type Dashboard = Awaited<ReturnType<typeof getDashboard>>;
