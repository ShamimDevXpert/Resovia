import {
  kdsColumns,
  minutesSince,
  orderKitchenState,
  tableState,
  type KdsStatus,
  type ModifierPick,
  type OrderSource,
  type OrderStatus,
  type OrderType,
  type SettleMethod,
  type Station,
  type TableState,
} from "@resovia/core/restaurant";
import {
  and,
  asc,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNotNull,
  lt,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import type { Tx } from "../client";
import { businessDate } from "../bookings/context";
import { user } from "../schema/auth";
import { bookingRooms, bookings, guests } from "../schema/bookings";
import { posOrderItems, posOrders, restaurantTables } from "../schema/restaurant";
import { rooms } from "../schema/rooms";
import { properties } from "../schema/tenancy";
import { effectiveRates, loadOutlet } from "./context";
import { getMenu } from "./menu";

export type OrderItemView = {
  id: string;
  menuItemId: string | null;
  name: string;
  nameBn: string | null;
  station: Station;
  quantity: number;
  unitPricePaisa: number;
  modifiers: ModifierPick[];
  lineTotalPaisa: number;
  note: string | null;
  kdsStatus: KdsStatus;
  awaitingApproval: boolean;
  sentAt: string | null;
  readyAt: string | null;
  servedAt: string | null;
  voidReason: string | null;
  version: number;
};

type Person = { id: string; name: string };

export type OrderView = {
  id: string;
  code: string;
  outletId: string;
  type: OrderType;
  source: OrderSource;
  status: OrderStatus;
  /** Kitchen progress for a live order, null once paid or void. */
  state: Exclude<TableState, "free" | "closed"> | null;
  readyCount: number;
  pendingCount: number;
  table: { id: string; name: string } | null;
  room: { id: string; number: string } | null;
  bookingId: string | null;
  guestName: string | null;
  covers: number | null;
  note: string | null;
  serviceChargeBps: number;
  vatBps: number;
  subtotalPaisa: number;
  discountPaisa: number;
  discountBps: number | null;
  discountReason: string | null;
  serviceChargePaisa: number;
  vatPaisa: number;
  totalPaisa: number;
  roundingPaisa: number;
  settleMethod: SettleMethod | null;
  paidPaisa: number | null;
  openedAt: string;
  openedBy: Person | null;
  minutesOpen: number;
  settledAt: string | null;
  settledBy: Person | null;
  voidReason: string | null;
  voidedAt: string | null;
  version: number;
  items: OrderItemView[];
};

const iso = (d: Date | null) => (d ? d.toISOString() : null);

const toItem = (i: typeof posOrderItems.$inferSelect): OrderItemView => ({
  id: i.id,
  menuItemId: i.menuItemId,
  name: i.name,
  nameBn: i.nameBn,
  station: i.station,
  quantity: i.quantity,
  unitPricePaisa: i.unitPricePaisa,
  modifiers: i.modifiers,
  lineTotalPaisa: i.lineTotalPaisa,
  note: i.note,
  kdsStatus: i.kdsStatus,
  awaitingApproval: i.awaitingApproval,
  sentAt: iso(i.sentAt),
  readyAt: iso(i.readyAt),
  servedAt: iso(i.servedAt),
  voidReason: i.voidReason,
  version: i.version,
});

/** Full views (items, table, room, people) for the given order rows. */
export const toOrderViews = async (
  tx: Tx,
  rows: (typeof posOrders.$inferSelect)[],
  now: Date = new Date(),
): Promise<OrderView[]> => {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const items = await tx
    .select()
    .from(posOrderItems)
    .where(inArray(posOrderItems.orderId, ids))
    .orderBy(asc(posOrderItems.createdAt), asc(posOrderItems.name));
  const tableIds = [...new Set(rows.map((r) => r.tableId).filter((x): x is string => !!x))];
  const roomIds = [...new Set(rows.map((r) => r.roomId).filter((x): x is string => !!x))];
  const userIds = [
    ...new Set(rows.flatMap((r) => [r.openedBy, r.settledBy]).filter((x): x is string => !!x)),
  ];
  const [tables, roomRows, people] = await Promise.all([
    tableIds.length
      ? tx
          .select({ id: restaurantTables.id, name: restaurantTables.name })
          .from(restaurantTables)
          .where(inArray(restaurantTables.id, tableIds))
      : [],
    roomIds.length
      ? tx
          .select({ id: rooms.id, number: rooms.number })
          .from(rooms)
          .where(inArray(rooms.id, roomIds))
      : [],
    userIds.length
      ? tx.select({ id: user.id, name: user.name }).from(user).where(inArray(user.id, userIds))
      : [],
  ]);
  const person = (id: string | null) => (id ? (people.find((p) => p.id === id) ?? null) : null);
  return rows.map((o) => {
    const mine = items.filter((i) => i.orderId === o.id);
    const live = o.status === "open" || o.status === "needs_approval";
    const kitchen = orderKitchenState(
      { status: mine.some((i) => i.awaitingApproval) ? "needs_approval" : o.status },
      mine.filter((i) => !i.awaitingApproval),
    );
    return {
      id: o.id,
      code: o.code,
      outletId: o.outletId,
      type: o.type,
      source: o.source,
      status: o.status,
      state: live ? kitchen.state : null,
      readyCount: kitchen.readyCount,
      pendingCount: mine.filter((i) => i.awaitingApproval).length,
      table: o.tableId ? (tables.find((t) => t.id === o.tableId) ?? null) : null,
      room: o.roomId ? (roomRows.find((r) => r.id === o.roomId) ?? null) : null,
      bookingId: o.bookingId,
      guestName: o.guestName,
      covers: o.covers,
      note: o.note,
      serviceChargeBps: o.serviceChargeBps,
      vatBps: o.vatBps,
      subtotalPaisa: o.subtotalPaisa,
      discountPaisa: o.discountPaisa,
      discountBps: o.discountBps,
      discountReason: o.discountReason,
      serviceChargePaisa: o.serviceChargePaisa,
      vatPaisa: o.vatPaisa,
      totalPaisa: o.totalPaisa,
      roundingPaisa: o.roundingPaisa,
      settleMethod: o.settleMethod,
      paidPaisa: o.paidPaisa,
      openedAt: o.openedAt.toISOString(),
      openedBy: person(o.openedBy),
      minutesOpen: minutesSince(o.openedAt, o.settledAt ?? o.voidedAt ?? now),
      settledAt: iso(o.settledAt),
      settledBy: person(o.settledBy),
      voidReason: o.voidReason,
      voidedAt: iso(o.voidedAt),
      version: o.version,
      items: mine.map(toItem),
    };
  });
};

export const getOrder = async (tx: Tx, propertyId: string, orderId: string) => {
  const rows = await tx
    .select()
    .from(posOrders)
    .where(and(eq(posOrders.id, orderId), eq(posOrders.propertyId, propertyId)));
  const [view] = await toOrderViews(tx, rows);
  return view ?? null;
};

/** Guests checked in right now, by room, for room service. */
export const listInHouseRooms = async (tx: Tx, propertyId: string) =>
  tx
    .select({
      bookingId: bookings.id,
      bookingCode: bookings.code,
      roomId: rooms.id,
      roomNumber: rooms.number,
      guestName: guests.fullName,
    })
    .from(bookings)
    .innerJoin(guests, eq(guests.id, bookings.guestId))
    .innerJoin(bookingRooms, eq(bookingRooms.bookingId, bookings.id))
    .innerJoin(rooms, eq(rooms.id, bookingRooms.roomId))
    .where(and(eq(bookings.propertyId, propertyId), eq(bookings.status, "checked_in")))
    .orderBy(asc(rooms.number));

const liveOrders = (tx: Tx, outletId: string) =>
  tx
    .select()
    .from(posOrders)
    .where(
      and(eq(posOrders.outletId, outletId), inArray(posOrders.status, ["open", "needs_approval"])),
    )
    .orderBy(asc(posOrders.openedAt));

/**
 * The POS screen: tables with their state, the live orders (with items, for
 * the order panel), the orderable menu and, with rooms, the in-house guests.
 */
export const getPosBoard = async (
  tx: Tx,
  input: { propertyId: string; outletId: string; hasRooms: boolean; now?: Date },
) => {
  const now = input.now ?? new Date();
  const { outlet, property } = await loadOutlet(tx, input.propertyId, input.outletId);
  const tables = await tx
    .select()
    .from(restaurantTables)
    .where(eq(restaurantTables.outletId, outlet.id))
    .orderBy(asc(restaurantTables.sort), asc(restaurantTables.name));
  const orders = await toOrderViews(tx, await liveOrders(tx, outlet.id), now);
  const menu = await getMenu(tx, input.propertyId, outlet.id);
  const inHouse = input.hasRooms ? await listInHouseRooms(tx, input.propertyId) : [];
  return {
    outlet: {
      id: outlet.id,
      name: outlet.name,
      rates: effectiveRates(outlet, property),
      waiterDiscountLimitBps: outlet.waiterDiscountLimitBps,
      roundingPaisa: property.invoiceRoundingPaisa,
    },
    hasRooms: input.hasRooms,
    tables: tables.map((t) => {
      const order = orders.find((o) => o.table?.id === t.id) ?? null;
      return {
        id: t.id,
        name: t.name,
        seats: t.seats,
        area: t.area,
        status: t.status,
        state: (order?.state ?? tableState(t, null)) as TableState,
        order: order
          ? {
              id: order.id,
              code: order.code,
              minutesOpen: order.minutesOpen,
              totalPaisa: order.totalPaisa,
              readyCount: order.readyCount,
            }
          : null,
      };
    }),
    orders,
    menu,
    inHouse,
  };
};

/** Kitchen display: live, sent items of the outlet in Queued / Preparing / Ready columns. */
export const getKds = async (
  tx: Tx,
  input: { propertyId: string; outletId: string; station: Station | "all"; now?: Date },
) => {
  const now = input.now ?? new Date();
  const { outlet } = await loadOutlet(tx, input.propertyId, input.outletId);
  const orders = await toOrderViews(
    tx,
    await tx
      .select()
      .from(posOrders)
      .where(and(eq(posOrders.outletId, outlet.id), eq(posOrders.status, "open")))
      .orderBy(asc(posOrders.openedAt)),
    now,
  );
  const items = orders.flatMap((o) =>
    o.items.filter((i) => i.sentAt && !i.awaitingApproval).map((i) => ({ ...i, orderId: o.id })),
  );
  const cols = kdsColumns(items, input.station);
  const ticket = (t: (typeof cols)["queued"][number]) => {
    const o = orders.find((x) => x.id === t.orderId)!;
    return {
      orderId: o.id,
      code: o.code,
      type: o.type,
      table: o.table?.name ?? null,
      room: o.room?.number ?? null,
      guestName: o.guestName,
      note: o.note,
      sentAt: t.sentAt,
      minutes: minutesSince(t.sentAt, now),
      items: t.items.map(({ orderId: _o, ...rest }) => rest),
    };
  };
  return {
    outlet: { id: outlet.id, name: outlet.name, kdsSound: outlet.kdsSound },
    station: input.station,
    columns: {
      queued: cols.queued.map(ticket),
      preparing: cols.preparing.map(ticket),
      ready: cols.ready.map(ticket),
    },
  };
};

export type OrderListFilter = {
  status?: OrderStatus | "live";
  type?: OrderType;
  date?: string;
  q?: string;
  page?: number;
  pageSize?: number;
};

/** Orders tab: newest first, filtered by status, type, business date or code/guest/table. */
export const listOrders = async (
  tx: Tx,
  input: { propertyId: string; outletId: string } & OrderListFilter,
) => {
  const { property } = await loadOutlet(tx, input.propertyId, input.outletId);
  const page = Math.max(1, input.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, input.pageSize ?? 30));
  const where: SQL[] = [eq(posOrders.outletId, input.outletId)];
  if (input.status === "live") where.push(inArray(posOrders.status, ["open", "needs_approval"]));
  else if (input.status) where.push(eq(posOrders.status, input.status));
  if (input.type) where.push(eq(posOrders.type, input.type));
  if (input.date)
    where.push(
      sql`(${posOrders.openedAt} AT TIME ZONE ${property.timezone})::date = ${input.date}::date`,
    );
  if (input.q?.trim()) {
    const like = `%${input.q.trim().replace(/[%_\\]/g, "\\$&")}%`;
    const tableMatch = tx
      .select({ id: restaurantTables.id })
      .from(restaurantTables)
      .where(ilike(restaurantTables.name, like));
    where.push(
      or(
        ilike(posOrders.code, like),
        ilike(posOrders.guestName, like),
        inArray(posOrders.tableId, tableMatch),
      )!,
    );
  }
  const [count] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(posOrders)
    .where(and(...where));
  const rows = await tx
    .select()
    .from(posOrders)
    .where(and(...where))
    .orderBy(desc(posOrders.openedAt))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  return { page, pageSize, total: count?.n ?? 0, items: await toOrderViews(tx, rows) };
};

/* ---------- reports ---------- */

export type RestaurantReport = Awaited<ReturnType<typeof getRestaurantReport>>;

/**
 * Sales between two business dates (inclusive), in the property's time zone.
 * Sales count by the day an order was paid; voids by the day they were voided.
 */
export const getRestaurantReport = async (
  tx: Tx,
  input: { propertyId: string; outletId: string; from: string; to: string },
) => {
  const { property } = await loadOutlet(tx, input.propertyId, input.outletId);
  const tz = property.timezone;
  const day = (col: typeof posOrders.settledAt) => sql`(${col} AT TIME ZONE ${tz})::date`;
  const inRange = (col: typeof posOrders.settledAt) =>
    and(
      isNotNull(col),
      sql`${day(col)} >= ${input.from}::date`,
      sql`${day(col)} <= ${input.to}::date`,
    );
  const settled = and(
    eq(posOrders.outletId, input.outletId),
    eq(posOrders.status, "settled"),
    inRange(posOrders.settledAt),
  );

  const [sum] = await tx
    .select({
      orders: sql<number>`count(*)::int`,
      sales: sql<number>`coalesce(sum(${posOrders.paidPaisa}), 0)::bigint`,
      subtotal: sql<number>`coalesce(sum(${posOrders.subtotalPaisa}), 0)::bigint`,
      discounts: sql<number>`coalesce(sum(${posOrders.discountPaisa}), 0)::bigint`,
      serviceCharge: sql<number>`coalesce(sum(${posOrders.serviceChargePaisa}), 0)::bigint`,
      vat: sql<number>`coalesce(sum(${posOrders.vatPaisa}), 0)::bigint`,
      rounding: sql<number>`coalesce(sum(${posOrders.roundingPaisa}), 0)::bigint`,
      covers: sql<number>`coalesce(sum(${posOrders.covers}), 0)::int`,
    })
    .from(posOrders)
    .where(settled);
  const byType = await tx
    .select({
      type: posOrders.type,
      orders: sql<number>`count(*)::int`,
      sales: sql<number>`coalesce(sum(${posOrders.paidPaisa}), 0)::bigint`,
    })
    .from(posOrders)
    .where(settled)
    .groupBy(posOrders.type);
  const byMethod = await tx
    .select({
      method: posOrders.settleMethod,
      orders: sql<number>`count(*)::int`,
      amount: sql<number>`coalesce(sum(${posOrders.paidPaisa}), 0)::bigint`,
    })
    .from(posOrders)
    .where(settled)
    .groupBy(posOrders.settleMethod);
  const byDay = await tx
    .select({
      date: sql<string>`to_char(${day(posOrders.settledAt)}, 'YYYY-MM-DD')`,
      orders: sql<number>`count(*)::int`,
      sales: sql<number>`coalesce(sum(${posOrders.paidPaisa}), 0)::bigint`,
    })
    .from(posOrders)
    .where(settled)
    .groupBy(sql`1`)
    .orderBy(sql`1`);
  const topItems = await tx
    .select({
      name: posOrderItems.name,
      quantity: sql<number>`sum(${posOrderItems.quantity})::int`,
      sales: sql<number>`sum(${posOrderItems.lineTotalPaisa})::bigint`,
    })
    .from(posOrderItems)
    .innerJoin(posOrders, eq(posOrders.id, posOrderItems.orderId))
    .where(and(settled, sql`${posOrderItems.kdsStatus} <> 'void'`))
    .groupBy(posOrderItems.name)
    .orderBy(desc(sql`sum(${posOrderItems.quantity})`), asc(posOrderItems.name))
    .limit(10);
  const [voidOrders] = await tx
    .select({
      orders: sql<number>`count(*)::int`,
      value: sql<number>`coalesce(sum(${posOrders.totalPaisa}), 0)::bigint`,
    })
    .from(posOrders)
    .where(
      and(
        eq(posOrders.outletId, input.outletId),
        eq(posOrders.status, "void"),
        inRange(posOrders.voidedAt),
      ),
    );
  const [voidItems] = await tx
    .select({
      items: sql<number>`count(*)::int`,
      value: sql<number>`coalesce(sum(${posOrderItems.lineTotalPaisa}), 0)::bigint`,
    })
    .from(posOrderItems)
    .innerJoin(posOrders, eq(posOrders.id, posOrderItems.orderId))
    .where(
      and(
        eq(posOrders.outletId, input.outletId),
        eq(posOrderItems.kdsStatus, "void"),
        isNotNull(posOrderItems.sentAt),
        sql`(${posOrderItems.voidedAt} AT TIME ZONE ${tz})::date >= ${input.from}::date`,
        sql`(${posOrderItems.voidedAt} AT TIME ZONE ${tz})::date <= ${input.to}::date`,
      ),
    );
  const n = (v: number | string | null | undefined) => Number(v ?? 0);
  const orders = n(sum?.orders);
  const sales = n(sum?.sales);
  return {
    from: input.from,
    to: input.to,
    timeZone: tz,
    orders,
    sales,
    net: n(sum?.subtotal) - n(sum?.discounts),
    discounts: n(sum?.discounts),
    serviceCharge: n(sum?.serviceCharge),
    vat: n(sum?.vat),
    rounding: n(sum?.rounding),
    covers: n(sum?.covers),
    averageTicket: orders ? Math.round(sales / orders) : 0,
    byType: byType.map((r) => ({ type: r.type, orders: n(r.orders), sales: n(r.sales) })),
    byMethod: byMethod.map((r) => ({
      method: r.method as SettleMethod,
      orders: n(r.orders),
      amount: n(r.amount),
    })),
    byDay: byDay.map((r) => ({ date: r.date, orders: n(r.orders), sales: n(r.sales) })),
    topItems: topItems.map((r) => ({ name: r.name, quantity: n(r.quantity), sales: n(r.sales) })),
    voids: {
      orders: n(voidOrders?.orders),
      orderValue: n(voidOrders?.value),
      items: n(voidItems?.items),
      itemValue: n(voidItems?.value),
    },
  };
};

/** Overview tab: today's sales and what is happening on the floor right now. */
export const getRestaurantOverview = async (
  tx: Tx,
  input: { propertyId: string; outletId: string; now?: Date },
) => {
  const now = input.now ?? new Date();
  const [property] = await tx
    .select({ timezone: properties.timezone })
    .from(properties)
    .where(eq(properties.id, input.propertyId));
  const today = businessDate(property?.timezone ?? "Asia/Dhaka", now);
  const report = await getRestaurantReport(tx, { ...input, from: today, to: today });
  const live = await toOrderViews(tx, await liveOrders(tx, input.outletId), now);
  const tables = await tx
    .select({ id: restaurantTables.id, status: restaurantTables.status })
    .from(restaurantTables)
    .where(eq(restaurantTables.outletId, input.outletId));
  const recent = await tx
    .select()
    .from(posOrders)
    .where(
      and(
        eq(posOrders.outletId, input.outletId),
        gte(posOrders.openedAt, new Date(now.getTime() - 36 * 3_600_000)),
        lt(posOrders.openedAt, new Date(now.getTime() + 60_000)),
      ),
    )
    .orderBy(desc(posOrders.openedAt))
    .limit(8);
  const liveItems = live.flatMap((o) => o.items).filter((i) => i.sentAt);
  return {
    businessDate: today,
    timeZone: property?.timezone ?? "Asia/Dhaka",
    today: report,
    live: {
      openOrders: live.filter((o) => o.status === "open").length,
      needsApproval: live.filter((o) => o.state === "needs_approval").length,
      tablesInUse: new Set(live.map((o) => o.table?.id).filter(Boolean)).size,
      tablesOpen: tables.filter((t) => t.status === "active").length,
      inKitchen: liveItems.filter((i) => i.kdsStatus === "queued" || i.kdsStatus === "preparing")
        .length,
      readyToServe: liveItems.filter((i) => i.kdsStatus === "ready").length,
      openValue: live.reduce((s, o) => s + o.totalPaisa, 0),
    },
    recent: await toOrderViews(tx, recent, now),
  };
};
