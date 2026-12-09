import { openBusinessDate } from "@resovia/core/night-audit";
import type { IsoDate } from "@resovia/core/rates";
import {
  datesInclusive,
  occupancyByDay,
  revenueBySource,
  soldNights,
  type NightRow,
  type SoldNight,
} from "@resovia/core/reports";
import { eq, sql } from "drizzle-orm";
import type { Tx } from "../client";
import { properties } from "../schema/tenancy";

/*
 * Reports v1 loaders. Everything is per property and per business date in the
 * property's time zone. Room figures come from the stay lines (nightly rates
 * after each booking's discount, before service charge and VAT): checked-in
 * and checked-out stays count, and confirmed stays count from the open
 * business date on (on the books). Cancelled, no-show and tentative do not.
 */

export class ReportError extends Error {
  constructor(
    public code: "not_found" | "invalid_request",
    message: string,
  ) {
    super(message);
  }
}

const n = (v: unknown) => Number(v ?? 0);
const rows = <T>(r: unknown): T[] => (r as { rows: T[] }).rows;

export const loadReportProperty = async (tx: Tx, propertyId: string, now = new Date()) => {
  const [p] = await tx
    .select({
      id: properties.id,
      name: properties.name,
      timezone: properties.timezone,
      businessDate: properties.businessDate,
    })
    .from(properties)
    .where(eq(properties.id, propertyId));
  if (!p) throw new ReportError("not_found", "Property not found.");
  return {
    ...p,
    openDate: openBusinessDate({ businessDate: p.businessDate, timeZone: p.timezone, now }),
  };
};

/** Rooms available per night: active rooms minus rooms with an out-of-order block on that night. */
export const loadAvailability = async (tx: Tx, propertyId: string, from: IsoDate, to: IsoDate) => {
  const [active] = rows<{ count: number }>(
    await tx.execute(
      sql`select count(*)::int as count from rooms where property_id = ${propertyId} and is_active`,
    ),
  );
  const blocked = rows<{ date: string; count: number }>(
    await tx.execute(sql`
      select to_char(d::date, 'YYYY-MM-DD') as date, count(distinct b.room_id)::int as count
      from generate_series(${from}::date, ${to}::date, interval '1 day') d
      join room_blocks b on b.property_id = ${propertyId}
        and b.start_date <= d::date and (b.end_date is null or b.end_date > d::date)
      join rooms r on r.id = b.room_id and r.is_active
      group by 1`),
  );
  const total = n(active?.count);
  const map = new Map(blocked.map((b) => [b.date, n(b.count)]));
  return (date: IsoDate) => Math.max(0, total - (map.get(date) ?? 0));
};

/** Sold nights in [from, to], each with its share of the booking discount. */
export const loadSoldNights = async (
  tx: Tx,
  propertyId: string,
  from: IsoDate,
  to: IsoDate,
  openDate: IsoDate,
): Promise<SoldNight[]> => {
  // Lines of every counted booking that touches the range; the discount is
  // spread over the whole booking, so whole bookings are loaded.
  const lines = rows<{
    booking_id: string;
    source: string;
    status: string;
    discount: string;
    room_type_id: string;
    check_in: string;
    nightly_rates: string[];
  }>(
    await tx.execute(sql`
      select b.id as booking_id, b.source, b.status, b.discount_paisa as discount,
             br.room_type_id, to_char(br.check_in, 'YYYY-MM-DD') as check_in, br.nightly_rates
      from bookings b
      join booking_rooms br on br.booking_id = b.id
      where b.property_id = ${propertyId}
        and b.status in ('confirmed', 'checked_in', 'checked_out')
        and b.check_in <= ${to}::date and b.check_out > ${from}::date
      order by b.id, br.check_in, br.id`),
  );
  const discounts = new Map(lines.map((l) => [l.booking_id, n(l.discount)]));
  const confirmed = new Set(lines.filter((l) => l.status === "confirmed").map((l) => l.booking_id));
  const nightRows: NightRow[] = lines.map((l) => ({
    bookingId: l.booking_id,
    source: l.source,
    roomTypeId: l.room_type_id,
    checkIn: l.check_in,
    nightlyRates: l.nightly_rates.map(Number),
  }));
  // A confirmed booking's past nights never happened (it becomes a no-show).
  return soldNights(nightRows, discounts, from, to).filter(
    (night) => !confirmed.has(night.bookingId) || night.date >= openDate,
  );
};

export const getOccupancyReport = async (
  tx: Tx,
  input: { propertyId: string; from: IsoDate; to: IsoDate; now?: Date },
) => {
  const p = await loadReportProperty(tx, input.propertyId, input.now);
  const [available, nights] = await Promise.all([
    loadAvailability(tx, input.propertyId, input.from, input.to),
    loadSoldNights(tx, input.propertyId, input.from, input.to, p.openDate),
  ]);
  const { days, total } = occupancyByDay(datesInclusive(input.from, input.to), available, nights);
  const types = rows<{ id: string; name: string }>(
    await tx.execute(
      sql`select id, name from room_types where property_id = ${input.propertyId} order by sort_order, name`,
    ),
  );
  const byType = types.map((t) => {
    const mine = nights.filter((x) => x.roomTypeId === t.id);
    return {
      roomTypeId: t.id,
      name: t.name,
      nights: mine.length,
      revenue: mine.reduce((a, x) => a + x.revenue, 0),
    };
  });
  return {
    from: input.from,
    to: input.to,
    timeZone: p.timezone,
    openBusinessDate: p.openDate,
    total,
    days,
    byType,
  };
};
export type OccupancyReport = Awaited<ReturnType<typeof getOccupancyReport>>;

export const getRevenueReport = async (
  tx: Tx,
  input: { propertyId: string; from: IsoDate; to: IsoDate; now?: Date },
) => {
  const p = await loadReportProperty(tx, input.propertyId, input.now);
  const nights = await loadSoldNights(tx, input.propertyId, input.from, input.to, p.openDate);
  const bySource = revenueBySource(nights);
  const [extras] = rows<{ revenue: string; service_charge: string; vat: string }>(
    await tx.execute(sql`
      select coalesce(sum(l.amount_paisa) filter (where l.kind <> 'room' and l.kind <> 'discount'), 0) as revenue,
             coalesce(sum(l.service_charge_paisa), 0) as service_charge,
             coalesce(sum(l.vat_paisa), 0) as vat
      from folio_lines l
      where l.property_id = ${input.propertyId}
        and coalesce(l.service_date, (l.posted_at at time zone ${p.timezone})::date)
            between ${input.from}::date and ${input.to}::date`),
  );
  const [pos] = rows<{ orders: number; sales: string; net: string }>(
    await tx.execute(sql`
      select count(*)::int as orders, coalesce(sum(paid_paisa), 0) as sales,
             coalesce(sum(subtotal_paisa - discount_paisa), 0) as net
      from pos_orders
      where property_id = ${input.propertyId} and status = 'settled'
        and settle_method is distinct from 'room'
        and (settled_at at time zone ${p.timezone})::date between ${input.from}::date and ${input.to}::date`),
  );
  const roomRevenue = nights.reduce((a, x) => a + x.revenue, 0);
  return {
    from: input.from,
    to: input.to,
    timeZone: p.timezone,
    roomRevenue,
    bySource,
    /** Fees and extras posted to folios (early/late fees, room service, adjustments), before tax. */
    folioExtras: n(extras?.revenue),
    folioServiceCharge: n(extras?.service_charge),
    folioVat: n(extras?.vat),
    /** Restaurant sales paid at the outlet (room-charged orders are in folio extras). */
    restaurant: { orders: n(pos?.orders), sales: n(pos?.sales), net: n(pos?.net) },
  };
};
export type RevenueReport = Awaited<ReturnType<typeof getRevenueReport>>;

export const PAYMENT_METHODS = [
  "cash",
  "card",
  "bkash",
  "nagad",
  "rocket",
  "bank",
  "other",
] as const;

/**
 * Money received by method: folio payments (refunds as negative lines) plus
 * restaurant orders paid at the outlet. Room-charged orders are paid through
 * the folio and are not counted twice.
 */
export const getPaymentsReport = async (
  tx: Tx,
  input: { propertyId: string; from: IsoDate; to: IsoDate; now?: Date },
) => {
  const p = await loadReportProperty(tx, input.propertyId, input.now);
  const folio = rows<{ method: string; count: number; received: string; refunded: string }>(
    await tx.execute(sql`
      select method::text as method, count(*) filter (where amount_paisa > 0)::int as count,
             coalesce(sum(amount_paisa) filter (where amount_paisa > 0), 0) as received,
             coalesce(-sum(amount_paisa) filter (where amount_paisa < 0), 0) as refunded
      from payments
      where property_id = ${input.propertyId}
        and (received_at at time zone ${p.timezone})::date between ${input.from}::date and ${input.to}::date
      group by 1`),
  );
  const pos = rows<{ method: string; count: number; amount: string }>(
    await tx.execute(sql`
      select settle_method as method, count(*)::int as count, coalesce(sum(paid_paisa), 0) as amount
      from pos_orders
      where property_id = ${input.propertyId} and status = 'settled' and settle_method <> 'room'
        and (settled_at at time zone ${p.timezone})::date between ${input.from}::date and ${input.to}::date
      group by 1`),
  );
  const daily = rows<{ date: string; amount: string }>(
    await tx.execute(sql`
      select date, sum(amount) as amount from (
        select to_char((received_at at time zone ${p.timezone})::date, 'YYYY-MM-DD') as date, amount_paisa as amount
        from payments where property_id = ${input.propertyId}
          and (received_at at time zone ${p.timezone})::date between ${input.from}::date and ${input.to}::date
        union all
        select to_char((settled_at at time zone ${p.timezone})::date, 'YYYY-MM-DD'), paid_paisa
        from pos_orders where property_id = ${input.propertyId} and status = 'settled' and settle_method <> 'room'
          and (settled_at at time zone ${p.timezone})::date between ${input.from}::date and ${input.to}::date
      ) x group by date order by date`),
  );
  const methods = PAYMENT_METHODS.map((method) => {
    const f = folio.find((r) => r.method === method);
    const r = pos.find((x) => x.method === method);
    const frontDesk = n(f?.received) - n(f?.refunded);
    const restaurant = n(r?.amount);
    return {
      method,
      count: n(f?.count) + n(r?.count),
      received: n(f?.received),
      refunded: n(f?.refunded),
      frontDesk,
      restaurant,
      net: frontDesk + restaurant,
    };
  }).filter((m) => m.count > 0 || m.refunded > 0);
  return {
    from: input.from,
    to: input.to,
    timeZone: p.timezone,
    methods,
    total: methods.reduce((a, m) => a + m.net, 0),
    byDay: daily.map((d) => ({ date: d.date, amount: n(d.amount) })),
  };
};
export type PaymentsReport = Awaited<ReturnType<typeof getPaymentsReport>>;

/** Every cashbox day (session) in the range, open ones included. */
export const getCashboxReport = async (
  tx: Tx,
  input: { propertyId: string; from: IsoDate; to: IsoDate; now?: Date },
) => {
  const p = await loadReportProperty(tx, input.propertyId, input.now);
  const sessions = rows<{
    id: string;
    cashbox: string;
    kind: string;
    business_date: string;
    status: "open" | "closed";
    opening: string;
    expected: string | null;
    counted: string | null;
    variance: string | null;
    cash_in: string;
    cash_out: string;
    opened_by: string | null;
    closed_by: string | null;
    approved_by: string | null;
    opened_at: Date;
    closed_at: Date | null;
  }>(
    await tx.execute(sql`
      select s.id, c.name as cashbox, c.kind::text as kind, to_char(s.business_date, 'YYYY-MM-DD') as business_date,
             s.status::text as status, s.opening_float_paisa as opening, s.expected_paisa as expected,
             s.counted_paisa as counted, s.variance_paisa as variance,
             coalesce((select sum(e.amount_paisa) from cashbox_entries e where e.session_id = s.id and e.direction = 'in'), 0) as cash_in,
             coalesce((select sum(e.amount_paisa) from cashbox_entries e where e.session_id = s.id and e.direction = 'out'), 0) as cash_out,
             uo.name as opened_by, uc.name as closed_by, ua.name as approved_by, s.opened_at, s.closed_at
      from cashbox_sessions s
      join cashboxes c on c.id = s.cashbox_id
      left join "user" uo on uo.id = s.opened_by
      left join "user" uc on uc.id = s.closed_by
      left join "user" ua on ua.id = s.approved_by
      where s.property_id = ${input.propertyId}
        and s.business_date between ${input.from}::date and ${input.to}::date
      order by s.business_date desc, c.name`),
  );
  const list = sessions.map((s) => ({
    id: s.id,
    cashbox: s.cashbox,
    kind: s.kind,
    businessDate: s.business_date,
    status: s.status,
    openingFloat: n(s.opening),
    cashIn: n(s.cash_in),
    cashOut: n(s.cash_out),
    expected: s.expected === null ? n(s.opening) + n(s.cash_in) - n(s.cash_out) : n(s.expected),
    counted: s.counted === null ? null : n(s.counted),
    variance: s.variance === null ? null : n(s.variance),
    openedBy: s.opened_by ?? "-",
    closedBy: s.closed_by,
    approvedBy: s.approved_by,
    openedAt: new Date(s.opened_at).toISOString(),
    closedAt: s.closed_at ? new Date(s.closed_at).toISOString() : null,
  }));
  const closed = list.filter((s) => s.status === "closed");
  return {
    from: input.from,
    to: input.to,
    timeZone: p.timezone,
    sessions: list,
    totals: {
      days: list.length,
      open: list.length - closed.length,
      cashIn: list.reduce((a, s) => a + s.cashIn, 0),
      cashOut: list.reduce((a, s) => a + s.cashOut, 0),
      variance: closed.reduce((a, s) => a + (s.variance ?? 0), 0),
      shortDays: closed.filter((s) => (s.variance ?? 0) < 0).length,
    },
  };
};
export type CashboxReport = Awaited<ReturnType<typeof getCashboxReport>>;

/** Restaurant sales by menu item, every outlet, paid orders only, voided items left out. */
export const getPosItemsReport = async (
  tx: Tx,
  input: { propertyId: string; from: IsoDate; to: IsoDate; outletId?: string | null; now?: Date },
) => {
  const p = await loadReportProperty(tx, input.propertyId, input.now);
  const outletFilter = input.outletId ? sql`and o.outlet_id = ${input.outletId}` : sql``;
  const items = rows<{
    name: string;
    name_bn: string | null;
    outlet: string;
    category: string | null;
    quantity: number;
    sales: string;
    orders: number;
  }>(
    await tx.execute(sql`
      select i.name, max(i.name_bn) as name_bn, ou.name as outlet, max(mc.name) as category,
             sum(i.quantity)::int as quantity, sum(i.line_total_paisa) as sales,
             count(distinct o.id)::int as orders
      from pos_order_items i
      join pos_orders o on o.id = i.order_id
      join outlets ou on ou.id = o.outlet_id
      left join menu_items mi on mi.id = i.menu_item_id
      left join menu_categories mc on mc.id = mi.category_id
      where o.property_id = ${input.propertyId} and o.status = 'settled' and i.kds_status <> 'void'
        and (o.settled_at at time zone ${p.timezone})::date between ${input.from}::date and ${input.to}::date
        ${outletFilter}
      group by i.name, ou.name
      order by sum(i.line_total_paisa) desc, i.name`),
  );
  const outlets = rows<{ id: string; name: string }>(
    await tx.execute(
      sql`select id, name from outlets where property_id = ${input.propertyId} order by name`,
    ),
  );
  const list = items.map((i) => ({
    name: i.name,
    nameBn: i.name_bn,
    outlet: i.outlet,
    category: i.category,
    quantity: n(i.quantity),
    orders: n(i.orders),
    sales: n(i.sales),
  }));
  return {
    from: input.from,
    to: input.to,
    timeZone: p.timezone,
    outlets,
    outletId: input.outletId ?? null,
    items: list,
    totals: {
      quantity: list.reduce((a, i) => a + i.quantity, 0),
      sales: list.reduce((a, i) => a + i.sales, 0),
    },
  };
};
export type PosItemsReport = Awaited<ReturnType<typeof getPosItemsReport>>;

/* ---------- one day, for the night audit and the dashboard ---------- */

/** Rooms, money and restaurant figures of one business date. */
export const getDayFigures = async (
  tx: Tx,
  input: { propertyId: string; date: IsoDate; openDate: IsoDate; timeZone: string },
) => {
  const { propertyId, date } = input;
  const [available, nights] = await Promise.all([
    loadAvailability(tx, propertyId, date, date),
    loadSoldNights(tx, propertyId, date, date, input.openDate),
  ]);
  const { total } = occupancyByDay([date], available, nights);
  const [moves] = rows<{ arrivals: number; departures: number; in_house: number }>(
    await tx.execute(sql`
      select
        count(*) filter (where b.check_in = ${date}::date and b.status in ('checked_in', 'checked_out'))::int as arrivals,
        count(*) filter (where b.check_out = ${date}::date and b.status = 'checked_out')::int as departures,
        count(*) filter (where b.status = 'checked_in' and b.check_in <= ${date}::date and b.check_out > ${date}::date)::int as in_house
      from bookings b where b.property_id = ${propertyId}
        and b.check_in <= ${date}::date and b.check_out >= ${date}::date`),
  );
  const payments = await getPaymentsReport(tx, { propertyId, from: date, to: date });
  const [pos] = rows<{ orders: number; sales: string }>(
    await tx.execute(sql`
      select count(*)::int as orders, coalesce(sum(paid_paisa), 0) as sales
      from pos_orders where property_id = ${propertyId} and status = 'settled'
        and (settled_at at time zone ${input.timeZone})::date = ${date}::date`),
  );
  return {
    roomsAvailable: total.available,
    roomsSold: total.sold,
    occupancyBps: total.occupancyBps,
    roomRevenuePaisa: total.revenue,
    adrPaisa: total.adrPaisa,
    revparPaisa: total.revparPaisa,
    arrivals: n(moves?.arrivals),
    departures: n(moves?.departures),
    inHouse: n(moves?.in_house),
    payments: payments.methods.map((m) => ({ method: m.method, amountPaisa: m.net })),
    paymentsTotalPaisa: payments.total,
    restaurant: { orders: n(pos?.orders), salesPaisa: n(pos?.sales) },
  };
};
