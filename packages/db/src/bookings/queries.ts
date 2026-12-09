import {
  chipTone,
  computeTotals,
  type BookingSource,
  type BookingStatus,
  type ChipTone,
} from "@resovia/core/bookings";
import { addDays, createGetAvailability, type IsoDate } from "@resovia/core/rates";
import { and, asc, desc, eq, gt, ilike, inArray, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import type { Tx } from "../client";
import { availabilityLoader } from "../rooms/availability-loader";
import {
  bookingRooms,
  bookings,
  guestDocuments,
  guests,
  payments,
  propertyEvents,
} from "../schema/bookings";
import { roomBlocks, roomTypes, rooms } from "../schema/rooms";
import { auditLogs } from "../schema/tenancy";
import { propertyToday } from "./context";

const paidSql = sql<number>`coalesce((select sum(amount_paisa) from payments p where p.booking_id = ${bookings.id}), 0)::bigint`;

export type BoardChip = {
  lineId: string;
  bookingId: string;
  code: string;
  guestName: string;
  source: BookingSource;
  status: BookingStatus;
  roomTypeId: string;
  roomId: string | null;
  checkIn: IsoDate;
  checkOut: IsoDate;
  priceMode: "quoted" | "deal";
  total: number;
  balance: number;
  version: number;
  tone: ChipTone;
};

/** Calendar and room board data for [from, from + days). */
export const getBoard = async (
  tx: Tx,
  propertyId: string,
  from: IsoDate,
  days: number,
  now?: Date,
) => {
  const to = addDays(from, days);
  const today = await propertyToday(tx, propertyId, now);
  const availability = await createGetAvailability(availabilityLoader(tx))(propertyId, from, to);

  const typeRows = await tx
    .select()
    .from(roomTypes)
    .where(and(eq(roomTypes.propertyId, propertyId), eq(roomTypes.isActive, true)))
    .orderBy(asc(roomTypes.sortOrder), asc(roomTypes.name));
  const roomRows = await tx
    .select()
    .from(rooms)
    .where(and(eq(rooms.propertyId, propertyId), eq(rooms.isActive, true)))
    .orderBy(sql`length(${rooms.number})`, asc(rooms.number));
  const blocks = await tx
    .select({
      id: roomBlocks.id,
      roomId: roomBlocks.roomId,
      startDate: roomBlocks.startDate,
      endDate: roomBlocks.endDate,
      reason: roomBlocks.reason,
    })
    .from(roomBlocks)
    .where(
      and(
        eq(roomBlocks.propertyId, propertyId),
        lt(roomBlocks.startDate, to),
        or(isNull(roomBlocks.endDate), gt(roomBlocks.endDate, from)),
      ),
    );
  const lineRows = await tx
    .select({
      line: bookingRooms,
      code: bookings.code,
      source: bookings.source,
      status: bookings.status,
      version: bookings.version,
      total: bookings.totalPaisa,
      paid: paidSql,
      guestName: guests.fullName,
    })
    .from(bookingRooms)
    .innerJoin(bookings, eq(bookings.id, bookingRooms.bookingId))
    .innerJoin(guests, eq(guests.id, bookings.guestId))
    .where(
      and(
        eq(bookingRooms.propertyId, propertyId),
        eq(bookingRooms.holdsInventory, true),
        lt(bookingRooms.checkIn, to),
        gt(bookingRooms.checkOut, from),
      ),
    )
    .orderBy(asc(bookingRooms.checkIn));

  const roomStatus = new Map(roomRows.map((r) => [r.id, r.status]));
  const chips: BoardChip[] = lineRows.map((r) => {
    const balance = Number(r.total) - Number(r.paid);
    return {
      lineId: r.line.id,
      bookingId: r.line.bookingId,
      code: r.code,
      guestName: r.guestName,
      source: r.source,
      status: r.status,
      roomTypeId: r.line.roomTypeId,
      roomId: r.line.roomId,
      checkIn: r.line.checkIn,
      checkOut: r.line.checkOut,
      priceMode: r.line.priceMode,
      total: r.line.nightlyRates.reduce((a, b) => a + b, 0),
      balance,
      version: r.version,
      tone: chipTone(
        {
          status: r.status,
          checkIn: r.line.checkIn,
          checkOut: r.line.checkOut,
          priceMode: r.line.priceMode,
          balance,
          roomStatus: r.line.roomId ? (roomStatus.get(r.line.roomId) ?? null) : null,
        },
        today,
      ),
    };
  });

  return {
    from,
    to,
    today,
    roomTypes: typeRows.map((t) => ({
      id: t.id,
      code: t.code,
      name: t.name,
      maxAdults: t.maxAdults,
      maxChildren: t.maxChildren,
      rooms: roomRows
        .filter((r) => r.roomTypeId === t.id)
        .map((r) => ({
          id: r.id,
          number: r.number,
          floor: r.floor,
          status: r.status,
          housekeepingStatus: r.housekeepingStatus,
          features: r.features,
        })),
      days: (availability.find((a) => a.roomTypeId === t.id)?.days ?? []).map((d) => ({
        date: d.date,
        price: d.price,
        free: d.free,
        total: d.total,
        closed: d.closed,
        minStay: d.minStay,
      })),
    })),
    blocks,
    chips,
  };
};

export type BookingListFilter = {
  q?: string;
  status?: BookingStatus[];
  source?: BookingSource[];
  from?: IsoDate;
  to?: IsoDate;
  page?: number;
  pageSize?: number;
};

/** Table view: newest arrivals first, searchable by code, guest name or phone. */
export const listBookings = async (tx: Tx, propertyId: string, filter: BookingListFilter) => {
  const page = Math.max(1, filter.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, filter.pageSize ?? 25));
  const where: SQL[] = [eq(bookings.propertyId, propertyId)];
  if (filter.q?.trim()) {
    const q = `%${filter.q.trim().replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
    where.push(or(ilike(bookings.code, q), ilike(guests.fullName, q), ilike(guests.phone, q))!);
  }
  if (filter.status?.length) where.push(inArray(bookings.status, filter.status));
  if (filter.source?.length) where.push(inArray(bookings.source, filter.source));
  if (filter.from) where.push(gt(bookings.checkOut, filter.from));
  if (filter.to) where.push(lt(bookings.checkIn, filter.to));

  const rows = await tx
    .select({
      id: bookings.id,
      code: bookings.code,
      status: bookings.status,
      source: bookings.source,
      checkIn: bookings.checkIn,
      checkOut: bookings.checkOut,
      total: bookings.totalPaisa,
      paid: paidSql,
      version: bookings.version,
      guestName: guests.fullName,
      guestPhone: guests.phone,
      rooms: sql<
        string[]
      >`coalesce((select array_agg(coalesce(r.number, '—') order by br.check_in) from booking_rooms br left join rooms r on r.id = br.room_id where br.booking_id = ${bookings.id}), '{}')`,
      count: sql<number>`count(*) over ()`.mapWith(Number),
    })
    .from(bookings)
    .innerJoin(guests, eq(guests.id, bookings.guestId))
    .where(and(...where))
    .orderBy(desc(bookings.checkIn), desc(bookings.code))
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  return {
    page,
    pageSize,
    total: rows[0]?.count ?? 0,
    items: rows.map(({ count: _count, paid, total, ...r }) => ({
      ...r,
      total: Number(total),
      paid: Number(paid),
      balance: Number(total) - Number(paid),
    })),
  };
};

/** Detail page: header, rooms, totals, payments, documents and the full change timeline. */
export const getBookingDetail = async (tx: Tx, propertyId: string, bookingId: string) => {
  const [row] = await tx
    .select({ booking: bookings, guest: guests })
    .from(bookings)
    .innerJoin(guests, eq(guests.id, bookings.guestId))
    .where(and(eq(bookings.id, bookingId), eq(bookings.propertyId, propertyId)));
  if (!row) return null;

  const lines = await tx
    .select({ line: bookingRooms, roomNumber: rooms.number, roomTypeName: roomTypes.name })
    .from(bookingRooms)
    .innerJoin(roomTypes, eq(roomTypes.id, bookingRooms.roomTypeId))
    .leftJoin(rooms, eq(rooms.id, bookingRooms.roomId))
    .where(eq(bookingRooms.bookingId, bookingId))
    .orderBy(asc(bookingRooms.checkIn));
  const paymentRows = await tx
    .select()
    .from(payments)
    .where(eq(payments.bookingId, bookingId))
    .orderBy(asc(payments.receivedAt));
  const documents = await tx
    .select({
      id: guestDocuments.id,
      kind: guestDocuments.kind,
      numberLast4: guestDocuments.numberLast4,
      contentType: guestDocuments.contentType,
      createdAt: guestDocuments.createdAt,
    })
    .from(guestDocuments)
    .where(eq(guestDocuments.guestId, row.guest.id))
    .orderBy(desc(guestDocuments.createdAt));
  const timeline = await tx
    .select({
      id: auditLogs.id,
      action: auditLogs.action,
      actorUserId: auditLogs.actorUserId,
      actorName: sql<
        string | null
      >`(select u.name from "user" u where u.id = ${auditLogs.actorUserId})`,
      before: auditLogs.before,
      after: auditLogs.after,
      createdAt: auditLogs.createdAt,
    })
    .from(auditLogs)
    .where(and(eq(auditLogs.entity, "booking"), eq(auditLogs.entityId, bookingId)))
    .orderBy(asc(auditLogs.createdAt), asc(auditLogs.id));

  const b = row.booking;
  const totals = computeTotals(
    lines.map((l) => ({ nightlyRates: l.line.nightlyRates })),
    paymentRows.map((p) => Number(p.amountPaisa)),
    b.discountPaisa > 0 ? { mode: "amount", value: Number(b.discountPaisa) } : null,
    Number(b.depositDuePaisa),
  );
  const today = await propertyToday(tx, propertyId);

  return {
    id: b.id,
    code: b.code,
    status: b.status,
    source: b.source,
    version: b.version,
    checkIn: b.checkIn,
    checkOut: b.checkOut,
    adults: b.adults,
    children: b.children,
    notes: b.notes,
    createdAt: b.createdAt.toISOString(),
    checkedInAt: b.checkedInAt?.toISOString() ?? null,
    checkedOutAt: b.checkedOutAt?.toISOString() ?? null,
    today,
    guest: {
      id: row.guest.id,
      fullName: row.guest.fullName,
      phone: row.guest.phone,
      email: row.guest.email,
      nationality: row.guest.nationality,
      isVip: row.guest.isVip,
      preferences: row.guest.preferences,
    },
    rooms: lines.map((l) => ({
      lineId: l.line.id,
      roomTypeId: l.line.roomTypeId,
      roomTypeName: l.roomTypeName,
      roomId: l.line.roomId,
      roomNumber: l.roomNumber,
      checkIn: l.line.checkIn,
      checkOut: l.line.checkOut,
      nights: l.line.nightlyRates.length,
      nightlyRates: l.line.nightlyRates,
      priceMode: l.line.priceMode,
      adults: l.line.adults,
      children: l.line.children,
    })),
    totals,
    depositDue: Number(b.depositDuePaisa),
    payments: paymentRows.map((p) => ({
      id: p.id,
      method: p.method,
      amount: Number(p.amountPaisa),
      reference: p.reference,
      isDeposit: p.isDeposit,
      receiptNo: p.receiptNo,
      reversesId: p.reversesId,
      receivedAt: p.receivedAt.toISOString(),
    })),
    documents: documents.map((d) => ({ ...d, createdAt: d.createdAt.toISOString() })),
    timeline: timeline.map((t) => ({ ...t, createdAt: t.createdAt.toISOString() })),
  };
};

/** Live feed rows after `afterId`, oldest first. */
export const readPropertyEvents = (tx: Tx, propertyId: string, afterId: number, limit = 100) =>
  tx
    .select()
    .from(propertyEvents)
    .where(and(eq(propertyEvents.propertyId, propertyId), gt(propertyEvents.id, afterId)))
    .orderBy(asc(propertyEvents.id))
    .limit(limit);

export const latestPropertyEventId = async (tx: Tx, propertyId: string) => {
  const [row] = await tx
    .select({ id: sql<number>`coalesce(max(${propertyEvents.id}), 0)`.mapWith(Number) })
    .from(propertyEvents)
    .where(eq(propertyEvents.propertyId, propertyId));
  return row?.id ?? 0;
};

export const searchGuests = (tx: Tx, q: string, limit = 10) => {
  const like = `%${q.trim().replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
  return tx
    .select({
      id: guests.id,
      fullName: guests.fullName,
      phone: guests.phone,
      email: guests.email,
      isVip: guests.isVip,
    })
    .from(guests)
    .where(or(ilike(guests.fullName, like), ilike(guests.phone, like), ilike(guests.email, like)))
    .orderBy(asc(guests.fullName))
    .limit(limit);
};

export type DeskRow = {
  id: string;
  code: string;
  status: (typeof bookings.$inferSelect)["status"];
  checkIn: string;
  checkOut: string;
  adults: number;
  children: number;
  guestName: string;
  guestPhone: string | null;
  rooms: string[];
  total: number;
  paid: number;
  balance: number;
  version: number;
};

/**
 * The front desk's day for the Staff app: who arrives, who leaves and who is
 * in house on `date`. Arrivals include those already checked in (shown done);
 * departures include those already checked out.
 */
export const listDeskDay = async (tx: Tx, propertyId: string, date: string) => {
  const rows = await tx
    .select({
      id: bookings.id,
      code: bookings.code,
      status: bookings.status,
      checkIn: bookings.checkIn,
      checkOut: bookings.checkOut,
      adults: bookings.adults,
      children: bookings.children,
      total: bookings.totalPaisa,
      paid: paidSql,
      version: bookings.version,
      guestName: guests.fullName,
      guestPhone: guests.phone,
      rooms: sql<
        string[]
      >`coalesce((select array_agg(coalesce(r.number, '—') order by br.check_in) from booking_rooms br left join rooms r on r.id = br.room_id where br.booking_id = ${bookings.id}), '{}')`,
    })
    .from(bookings)
    .innerJoin(guests, eq(guests.id, bookings.guestId))
    .where(
      and(
        eq(bookings.propertyId, propertyId),
        or(
          and(
            eq(bookings.checkIn, date),
            inArray(bookings.status, ["tentative", "confirmed", "checked_in", "no_show"]),
          ),
          and(eq(bookings.checkOut, date), inArray(bookings.status, ["checked_in", "checked_out"])),
          eq(bookings.status, "checked_in"),
        ),
      ),
    )
    .orderBy(asc(guests.fullName))
    .limit(500);
  const items: DeskRow[] = rows.map(({ paid, total, ...r }) => ({
    ...r,
    total: Number(total),
    paid: Number(paid),
    balance: Number(total) - Number(paid),
  }));
  return {
    date,
    arrivals: items.filter((b) => b.checkIn === date && b.status !== "checked_out"),
    departures: items.filter((b) => b.checkOut === date),
    inHouse: items.filter((b) => b.status === "checked_in"),
  };
};
