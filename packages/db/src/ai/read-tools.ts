import {
  briefFor,
  findTool,
  hasPermission,
  wrapUntrusted,
  type BriefNumbers,
} from "@resovia/core/ai";
import { addDays, isIsoDate } from "@resovia/core/rates";
import { createGetAvailability } from "@resovia/core/rates";
import { formatQty, stockLevel } from "@resovia/core/inventory";
import { sql } from "drizzle-orm";
import type { Tx } from "../client";
import { listCashboxes } from "../cashbox/queries";
import { totalsForSessions } from "../cashbox/totals";
import { availabilityLoader } from "../rooms/availability-loader";
import { buildBriefNumbers, getBrief } from "./briefs";
import { maskPhone, n, propertyFacts, rows, type AiActor } from "./common";
import { AiError } from "./errors";

/**
 * The assistant's read tools. Each one runs inside the request's withTenant
 * transaction (RLS scopes it to the tenant), is limited to one property, and
 * re-checks the member's permission. Guest-written text comes back wrapped in
 * <guest_data>; phone numbers are masked; no ID documents or payment
 * references are ever returned.
 */

export type ToolContext = AiActor & {
  propertyId: string;
  /** Plan features of the tenant; a tool whose feature is off is refused. */
  features: readonly string[];
};

type Input = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

const dateOr = (v: unknown, fallback: string) => {
  const s = str(v);
  if (!s) return fallback;
  if (!isIsoDate(s)) throw new AiError("invalid_request", "Use a YYYY-MM-DD date.");
  return s;
};

const guest = (name: string | null) => (name ? wrapUntrusted("guest_name", name, 120) : null);

const bookingsOnDate = async (tx: Tx, c: ToolContext, input: Input) => {
  const f = await propertyFacts(tx, c.propertyId);
  const date = dateOr(input.date, f.businessDate);
  const list = rows<{
    code: string;
    status: string;
    check_in: string;
    check_out: string;
    guest: string;
    phone: string | null;
    adults: number;
    children: number;
    total: string;
    paid: string;
    rooms: string[] | null;
  }>(
    await tx.execute(sql`
      select b.code, b.status, to_char(b.check_in,'YYYY-MM-DD') as check_in,
        to_char(b.check_out,'YYYY-MM-DD') as check_out, g.full_name as guest, g.phone,
        b.adults, b.children, b.total_paisa as total,
        coalesce((select sum(p.amount_paisa) from payments p where p.booking_id = b.id), 0) as paid,
        (select array_agg(r.number order by r.number) from booking_rooms br
          join rooms r on r.id = br.room_id where br.booking_id = b.id) as rooms
      from bookings b join guests g on g.id = b.guest_id
      where b.property_id = ${c.propertyId}
        and b.status not in ('cancelled','no_show')
        and (b.check_in = ${date}::date or b.check_out = ${date}::date
          or (b.check_in < ${date}::date and b.check_out > ${date}::date))
      order by b.check_in, b.code
      limit 200`),
  );
  const view = (b: (typeof list)[number]) => ({
    booking: b.code,
    guest: guest(b.guest),
    phone: maskPhone(b.phone),
    status: b.status,
    checkIn: b.check_in,
    checkOut: b.check_out,
    guests: b.adults + b.children,
    rooms: b.rooms ?? [],
    totalPaisa: n(b.total),
    balancePaisa: n(b.total) - n(b.paid),
  });
  const arrivals = list.filter((b) => b.check_in === date);
  const departures = list.filter((b) => b.check_out === date);
  const inHouse = list.filter((b) => b.check_in < date && b.check_out > date);
  return {
    date,
    counts: {
      arrivals: arrivals.length,
      arrivalsCheckedIn: arrivals.filter((b) => b.status === "checked_in").length,
      departures: departures.length,
      departuresCheckedOut: departures.filter((b) => b.status === "checked_out").length,
      stayingOver: inHouse.length,
    },
    arrivals: arrivals.map(view),
    departures: departures.map(view),
    stayingOver: inHouse.map(view),
  };
};

const findBooking = async (tx: Tx, c: ToolContext, input: Input) => {
  const q = str(input.query);
  if (q.length < 2) throw new AiError("invalid_request", "Search for at least two characters.");
  const like = `%${q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
  const found = rows<{
    id: string;
    code: string;
    status: string;
    check_in: string;
    check_out: string;
    guest: string;
    phone: string | null;
    total: string;
  }>(
    await tx.execute(sql`
      select b.id, b.code, b.status, to_char(b.check_in,'YYYY-MM-DD') as check_in,
        to_char(b.check_out,'YYYY-MM-DD') as check_out, g.full_name as guest, g.phone, b.total_paisa as total
      from bookings b join guests g on g.id = b.guest_id
      where b.property_id = ${c.propertyId}
        and (b.code ilike ${like} or g.full_name ilike ${like})
      order by b.check_in desc limit 10`),
  );
  return {
    bookings: found.map((b) => ({
      bookingId: b.id,
      booking: b.code,
      guest: guest(b.guest),
      phone: maskPhone(b.phone),
      status: b.status,
      checkIn: b.check_in,
      checkOut: b.check_out,
      totalPaisa: n(b.total),
    })),
  };
};

const roomStatus = async (tx: Tx, c: ToolContext) => {
  const list = rows<{
    id: string;
    number: string;
    floor: number | null;
    type: string;
    status: string;
    hk: string;
  }>(
    await tx.execute(sql`
      select r.id, r.number, r.floor, t.name as type, r.status::text as status,
        r.housekeeping_status::text as hk
      from rooms r join room_types t on t.id = r.room_type_id
      where r.property_id = ${c.propertyId} and r.is_active
      order by r.number`),
  );
  const count = (s: string) => list.filter((r) => r.status === s).length;
  return {
    counts: {
      total: list.length,
      vacantClean: count("vacant_clean"),
      vacantDirty: count("vacant_dirty"),
      occupied: count("occupied"),
      outOfOrder: count("out_of_order"),
    },
    rooms: list.map((r) => ({
      roomId: r.id,
      room: r.number,
      floor: r.floor,
      type: r.type,
      state: r.status,
      housekeeping: r.hk,
    })),
  };
};

const availability = async (tx: Tx, c: ToolContext, input: Input) => {
  const f = await propertyFacts(tx, c.propertyId);
  const from = dateOr(input.from, f.businessDate);
  const to = dateOr(input.to, addDays(from, 1));
  if (to <= from) throw new AiError("invalid_request", "`to` must be after `from`.");
  if (addDays(from, 31) < to) throw new AiError("invalid_request", "Ask for at most 31 nights.");
  const types = await createGetAvailability(availabilityLoader(tx))(c.propertyId, from, to);
  return {
    from,
    to,
    roomTypes: types.map((t) => ({
      type: t.roomTypeName,
      freeEveryNight: Math.min(...t.days.map((d) => (d.closed ? 0 : d.free))),
      nights: t.days.map((d) => ({
        date: d.date,
        free: d.free,
        pricePaisa: d.price,
        closed: d.closed,
      })),
    })),
  };
};

const housekeepingBoard = async (tx: Tx, c: ToolContext) => {
  const tasks = rows<{
    room: string;
    type: string;
    status: string;
    assigned: string | null;
    note: string | null;
  }>(
    await tx.execute(sql`
      select r.number as room, t.task_type::text as type, t.status::text as status,
        u.name as assigned, t.note
      from hk_tasks t join rooms r on r.id = t.room_id
      left join "user" u on u.id = t.assigned_to
      where t.property_id = ${c.propertyId}
        and t.status not in ('ready','cancelled')
      order by t.due_at limit 100`),
  );
  const dirty = rows<{ number: string }>(
    await tx.execute(sql`
      select number from rooms where property_id = ${c.propertyId} and is_active
        and status = 'vacant_dirty' order by number`),
  ).map((r) => r.number);
  const tickets = rows<{
    number: string;
    room: string | null;
    location: string | null;
    title: string;
    priority: string;
    status: string;
  }>(
    await tx.execute(sql`
      select m.number, r.number as room, m.location, m.title, m.priority::text as priority,
        m.status::text as status
      from maintenance_tickets m left join rooms r on r.id = m.room_id
      where m.property_id = ${c.propertyId} and m.status in ('open','in_progress')
      order by case m.priority when 'urgent' then 0 when 'high' then 1 when 'normal' then 2 else 3 end
      limit 50`),
  );
  return { openTasks: tasks, dirtyRooms: dirty, openTickets: tickets };
};

const cashToday = async (tx: Tx, c: ToolContext) => {
  const boxes = await listCashboxes(tx, c.propertyId);
  const open = boxes.filter((b) => b.session);
  const totals = await totalsForSessions(
    tx,
    open.map((b) => ({ id: b.session!.id, openingFloatPaisa: b.session!.floatPaisa })),
  );
  const f = await propertyFacts(tx, c.propertyId);
  const byMethod = rows<{ method: string; total: string }>(
    await tx.execute(sql`
      select method::text as method, sum(amount_paisa) as total from payments
      where property_id = ${c.propertyId}
        and (received_at at time zone ${f.timeZone})::date = ${f.businessDate}::date
      group by method order by method`),
  );
  return {
    businessDate: f.businessDate,
    drawers: boxes.map((b) => {
      const t = b.session ? totals.get(b.session.id) : null;
      return {
        drawer: b.name,
        open: Boolean(b.session),
        floatPaisa: b.session?.floatPaisa ?? 0,
        cashInPaisa: t?.cashInPaisa ?? 0,
        cashOutPaisa: t?.cashOutPaisa ?? 0,
        expectedPaisa: b.session?.expectedPaisa ?? 0,
      };
    }),
    expectedOnPropertyPaisa: open.reduce((s, b) => s + b.session!.expectedPaisa, 0),
    paymentsTodayByMethod: byMethod.map((m) => ({ method: m.method, totalPaisa: n(m.total) })),
  };
};

const stockLevels = async (tx: Tx, c: ToolContext, input: Input) => {
  const items = rows<{
    id: string;
    name: string;
    unit: string;
    on_hand: string;
    reorder: string | null;
  }>(
    await tx.execute(sql`
      select id, name, unit, on_hand_milli as on_hand, reorder_level_milli as reorder
      from stock_items where property_id = ${c.propertyId} and is_active
      order by name limit 300`),
  ).map((i) => {
    const level = stockLevel(n(i.on_hand), i.reorder === null ? null : n(i.reorder));
    return {
      itemId: i.id,
      item: i.name,
      onHand: `${formatQty(n(i.on_hand))} ${i.unit}`,
      reorderAt: i.reorder === null ? null : `${formatQty(n(i.reorder))} ${i.unit}`,
      level,
    };
  });
  const rank = { out: 0, low: 1, ok: 2 } as const;
  const sorted = items.sort((a, b) => rank[a.level] - rank[b.level]);
  const shown = input.only_low === true ? sorted.filter((i) => i.level !== "ok") : sorted;
  return {
    counts: {
      items: items.length,
      low: items.filter((i) => i.level === "low").length,
      out: items.filter((i) => i.level === "out").length,
    },
    items: shown.slice(0, 60),
  };
};

const attendanceToday = async (tx: Tx, c: ToolContext) => {
  const b = await buildBriefNumbers(tx, { ...c, propertyId: c.propertyId });
  return { businessDate: b.businessDate, attendance: b.attendance };
};

const guestChat = async (tx: Tx, c: ToolContext, input: Input) => {
  const id = str(input.booking_id);
  const [b] = rows<{
    id: string;
    code: string;
    status: string;
    check_in: string;
    check_out: string;
    guest: string;
    total: string;
    paid: string;
  }>(
    await tx.execute(sql`
      select b.id, b.code, b.status, to_char(b.check_in,'YYYY-MM-DD') as check_in,
        to_char(b.check_out,'YYYY-MM-DD') as check_out, g.full_name as guest, b.total_paisa as total,
        coalesce((select sum(p.amount_paisa) from payments p where p.booking_id = b.id), 0) as paid
      from bookings b join guests g on g.id = b.guest_id
      where b.property_id = ${c.propertyId}
        and (b.id::text = ${id} or b.code = ${id})`),
  );
  if (!b) throw new AiError("not_found", "Booking not found.");
  const lines = rows<{ sender: string; body: string; at: string }>(
    await tx.execute(sql`
      select sender, body, to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI"Z"') as at
      from chat_messages where booking_id = ${b.id} order by id desc limit 30`),
  ).reverse();
  return {
    bookingId: b.id,
    booking: b.code,
    status: b.status,
    checkIn: b.check_in,
    checkOut: b.check_out,
    guest: guest(b.guest),
    totalPaisa: n(b.total),
    balancePaisa: n(b.total) - n(b.paid),
    messages: lines.map((m) => ({
      from: m.sender,
      at: m.at,
      text: m.sender === "guest" ? wrapUntrusted("chat_message", m.body) : m.body,
    })),
  };
};

const dailyBrief = async (tx: Tx, c: ToolContext) => {
  const f = await propertyFacts(tx, c.propertyId);
  const stored = await getBrief(tx, c.propertyId, f.businessDate);
  const numbers: BriefNumbers = stored?.numbers ?? (await buildBriefNumbers(tx, c));
  return briefFor(numbers, briefAccess(c));
};

/** What parts of the brief this member may see (permission and plan). */
export const briefAccess = (c: { permissions: readonly string[]; features: readonly string[] }) => {
  const on = (f: string) => c.features.includes(f);
  return {
    bookings: hasPermission(c.permissions, "bookings:read") && on("bookings"),
    rooms: hasPermission(c.permissions, "rooms:read") && on("rooms"),
    inventory: hasPermission(c.permissions, "inventory:read") && on("inventory"),
    staff: hasPermission(c.permissions, "staff:read") && on("staff"),
    cash: hasPermission(c.permissions, "cashbox:read") && on("cashbox"),
  };
};

const LOADERS: Record<string, (tx: Tx, c: ToolContext, input: Input) => Promise<unknown>> = {
  daily_brief: dailyBrief,
  bookings_on_date: bookingsOnDate,
  find_booking: findBooking,
  room_status: roomStatus,
  availability,
  housekeeping_board: housekeepingBoard,
  cash_today: cashToday,
  stock_levels: stockLevels,
  attendance_today: attendanceToday,
  guest_chat: guestChat,
};

/**
 * Run one read tool. Refuses tools the member's role or plan doesn't allow,
 * whatever the model asked for.
 */
export const runReadTool = async (
  tx: Tx,
  c: ToolContext,
  name: string,
  input: unknown,
): Promise<unknown> => {
  const def = findTool(name);
  const loader = LOADERS[name];
  if (!def || def.kind !== "read" || !loader) throw new AiError("not_found", `No tool ${name}.`);
  if (!hasPermission(c.permissions, def.permission) || !c.features.includes(def.feature))
    throw new AiError("forbidden", "This role can't see that.");
  const args = typeof input === "object" && input !== null ? (input as Input) : {};
  return loader(tx, c, args);
};

export const READ_TOOL_NAMES = Object.keys(LOADERS);
