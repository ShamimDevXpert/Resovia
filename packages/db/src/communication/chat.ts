import { addDays, todayIn } from "@resovia/core/rates";
import { and, asc, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { getDb, type Db, type Tx } from "../client";
import { appendEvent } from "../bookings/context";
import { bookingRooms, bookings, guests } from "../schema/bookings";
import { chatMessages, guestPortalLinks, guestReviews } from "../schema/communication";
import { roomTypes } from "../schema/rooms";
import { properties } from "../schema/tenancy";
import { CommsError, newPublicToken, PUBLIC_TOKEN, type CommsActor } from "./common";

export const CHAT_MAX_LENGTH = 2000;
/** A guest can still write this many days after check-out. */
export const CHAT_OPEN_DAYS_AFTER = 14;
/** Flood guard for the public page: guest messages per booking per 10 minutes. */
export const GUEST_CHAT_BURST = 20;

export const CHAT_TOPIC = "chat.message";

/** The booking's private stay-page token, created on first use. */
export const ensurePortalToken = async (
  tx: Tx,
  tenantId: string,
  propertyId: string,
  bookingId: string,
): Promise<string> => {
  const [found] = await tx
    .select({ token: guestPortalLinks.token })
    .from(guestPortalLinks)
    .where(eq(guestPortalLinks.bookingId, bookingId));
  if (found) return found.token;
  const [row] = await tx
    .insert(guestPortalLinks)
    .values({ tenantId, propertyId, bookingId, token: newPublicToken() })
    .onConflictDoNothing()
    .returning({ token: guestPortalLinks.token });
  if (row) return row.token;
  const [again] = await tx
    .select({ token: guestPortalLinks.token })
    .from(guestPortalLinks)
    .where(eq(guestPortalLinks.bookingId, bookingId));
  return again!.token;
};

export type PortalRef = { tenantId: string; propertyId: string; bookingId: string };

/** The stay behind a portal token (SECURITY DEFINER lookup), or null. */
export const lookupGuestPortal = async (
  token: string,
  db: Db = getDb(),
): Promise<PortalRef | null> => {
  if (!PUBLIC_TOKEN.test(token)) return null;
  const res = await db.execute(sql`select * from app.find_guest_portal(${token})`);
  const r = res.rows[0] as Record<string, string> | undefined;
  return r
    ? { tenantId: r.tenant_id!, propertyId: r.property_id!, bookingId: r.booking_id! }
    : null;
};

const toMessage = (m: typeof chatMessages.$inferSelect, names: Map<string, string>) => ({
  id: m.id,
  sender: m.sender,
  authorName: m.authorUserId ? (names.get(m.authorUserId) ?? null) : null,
  body: m.body,
  createdAt: m.createdAt.toISOString(),
  readByStaffAt: m.readByStaffAt?.toISOString() ?? null,
  readByGuestAt: m.readByGuestAt?.toISOString() ?? null,
});

const authorNames = async (tx: Tx, ids: (string | null)[]) => {
  const unique = [...new Set(ids.filter((x): x is string => !!x))];
  if (unique.length === 0) return new Map<string, string>();
  const res = await tx.execute(
    sql`select id, name from "user" where id in (${sql.join(
      unique.map((u) => sql`${u}`),
      sql`, `,
    )})`,
  );
  return new Map((res.rows as { id: string; name: string }[]).map((r) => [r.id, r.name]));
};

const loadBooking = async (tx: Tx, propertyId: string, bookingId: string) => {
  const [row] = await tx
    .select({ booking: bookings, guest: guests })
    .from(bookings)
    .innerJoin(guests, eq(guests.id, bookings.guestId))
    .where(and(eq(bookings.id, bookingId), eq(bookings.propertyId, propertyId)));
  if (!row) throw new CommsError("not_found", "Booking not found.");
  return row;
};

/* ---------- staff side ---------- */

export type InboxFilter = "active" | "unread" | "all";

/**
 * Conversations at a property, newest first. "active" = stays arriving within
 * a week, in house, or left in the last two weeks, plus any with unread lines.
 */
export const chatInbox = async (
  tx: Tx,
  propertyId: string,
  opts: { filter?: InboxFilter; q?: string; limit?: number } = {},
) => {
  const [p] = await tx.select().from(properties).where(eq(properties.id, propertyId));
  if (!p) throw new CommsError("not_found", "Property not found.");
  const today = todayIn(p.timezone);
  const filter = opts.filter ?? "active";
  const unread = sql<number>`(select count(*)::int from chat_messages c where c.tenant_id = "bookings"."tenant_id" and c.booking_id = "bookings"."id" and c.sender = 'guest' and c.read_by_staff_at is null)`;
  const lastAt = sql<Date | null>`(select max(c.created_at) from chat_messages c where c.tenant_id = "bookings"."tenant_id" and c.booking_id = "bookings"."id")`;
  const lastBody = sql<
    string | null
  >`(select c.body from chat_messages c where c.tenant_id = "bookings"."tenant_id" and c.booking_id = "bookings"."id" order by c.id desc limit 1)`;
  const lastSender = sql<
    "guest" | "staff" | null
  >`(select c.sender from chat_messages c where c.tenant_id = "bookings"."tenant_id" and c.booking_id = "bookings"."id" order by c.id desc limit 1)`;
  const hasChat = sql`exists (select 1 from chat_messages c where c.tenant_id = "bookings"."tenant_id" and c.booking_id = "bookings"."id")`;
  const conds = [eq(bookings.propertyId, propertyId)];
  if (filter === "unread") conds.push(sql`${unread} > 0`);
  if (filter === "active") {
    conds.push(
      sql`(${unread} > 0 or (${bookings.status} in ('confirmed','checked_in','checked_out') and ${bookings.checkIn} <= ${addDays(today, 7)} and ${bookings.checkOut} >= ${addDays(today, -CHAT_OPEN_DAYS_AFTER)}))`,
    );
  }
  if (filter === "all") conds.push(hasChat);
  if (opts.q?.trim()) {
    const q = `%${opts.q.trim().toLowerCase()}%`;
    conds.push(
      sql`(lower(${guests.fullName}) like ${q} or lower(${bookings.code}) like ${q} or coalesce(${guests.phone}, '') like ${q})`,
    );
  }
  const rows = await tx
    .select({
      bookingId: bookings.id,
      code: bookings.code,
      status: bookings.status,
      checkIn: bookings.checkIn,
      checkOut: bookings.checkOut,
      guestId: guests.id,
      guestName: guests.fullName,
      guestPhone: guests.phone,
      isVip: guests.isVip,
      unread,
      lastAt,
      lastBody,
      lastSender,
    })
    .from(bookings)
    .innerJoin(guests, eq(guests.id, bookings.guestId))
    .where(and(...conds))
    .orderBy(sql`${lastAt} desc nulls last`, asc(bookings.checkIn))
    .limit(Math.min(opts.limit ?? 60, 200));
  return {
    today,
    items: rows.map((r) => ({
      ...r,
      lastAt: r.lastAt ? new Date(r.lastAt).toISOString() : null,
    })),
    unreadTotal: rows.reduce((s, r) => s + r.unread, 0),
  };
};

/** Unread guest lines at a property (the sidebar and tab badge). */
export const unreadChatCount = async (tx: Tx, propertyId: string) => {
  const [r] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(chatMessages)
    .where(
      and(
        eq(chatMessages.propertyId, propertyId),
        eq(chatMessages.sender, "guest"),
        isNull(chatMessages.readByStaffAt),
      ),
    );
  return r?.n ?? 0;
};

/** One conversation. Opening it marks the guest's lines read. */
export const chatThread = async (
  tx: Tx,
  actor: CommsActor,
  propertyId: string,
  bookingId: string,
  opts: { markRead?: boolean; afterId?: number } = {},
) => {
  const { booking: b, guest: g } = await loadBooking(tx, propertyId, bookingId);
  if (opts.markRead !== false) {
    await tx
      .update(chatMessages)
      .set({ readByStaffAt: new Date() })
      .where(
        and(
          eq(chatMessages.bookingId, bookingId),
          eq(chatMessages.sender, "guest"),
          isNull(chatMessages.readByStaffAt),
        ),
      );
  }
  const messages = await tx
    .select()
    .from(chatMessages)
    .where(
      and(
        eq(chatMessages.bookingId, bookingId),
        opts.afterId ? gt(chatMessages.id, opts.afterId) : undefined,
      ),
    )
    .orderBy(asc(chatMessages.id))
    .limit(500);
  const names = await authorNames(
    tx,
    messages.map((m) => m.authorUserId),
  );
  const token = await ensurePortalToken(tx, actor.tenantId, propertyId, bookingId);
  return {
    booking: {
      id: b.id,
      code: b.code,
      status: b.status,
      checkIn: b.checkIn,
      checkOut: b.checkOut,
    },
    guest: {
      id: g.id,
      fullName: g.fullName,
      phone: g.phone,
      email: g.email,
      isVip: g.isVip,
    },
    portalToken: token,
    messages: messages.map((m) => toMessage(m, names)),
  };
};

const chatClosed = (b: typeof bookings.$inferSelect, today: string) =>
  b.status === "cancelled" ||
  b.status === "no_show" ||
  (b.status === "checked_out" && b.checkOut < addDays(today, -CHAT_OPEN_DAYS_AFTER));

const cleanBody = (body: string) => {
  const text = body.replace(/\r\n/g, "\n").trim();
  if (!text) throw new CommsError("invalid_request", "Write a message first.");
  if (text.length > CHAT_MAX_LENGTH)
    throw new CommsError("invalid_request", `Keep a message under ${CHAT_MAX_LENGTH} characters.`);
  return text;
};

export const sendStaffChat = async (
  tx: Tx,
  actor: CommsActor & { userId: string },
  propertyId: string,
  bookingId: string,
  body: string,
) => {
  const text = cleanBody(body);
  await loadBooking(tx, propertyId, bookingId);
  await ensurePortalToken(tx, actor.tenantId, propertyId, bookingId);
  const [m] = await tx
    .insert(chatMessages)
    .values({
      tenantId: actor.tenantId,
      propertyId,
      bookingId,
      sender: "staff",
      authorUserId: actor.userId,
      body: text,
    })
    .returning();
  // Staff replying means they have read the guest's lines.
  await tx
    .update(chatMessages)
    .set({ readByStaffAt: new Date() })
    .where(
      and(
        eq(chatMessages.bookingId, bookingId),
        eq(chatMessages.sender, "guest"),
        isNull(chatMessages.readByStaffAt),
      ),
    );
  await appendEvent(tx, {
    tenantId: actor.tenantId,
    propertyId,
    topic: CHAT_TOPIC,
    entityId: bookingId,
    version: m!.id,
    actorUserId: actor.userId,
  });
  const names = await authorNames(tx, [actor.userId]);
  return toMessage(m!, names);
};

/* ---------- guest side (public stay page) ---------- */

/** What the guest's stay page shows. Opening it marks staff lines read by the guest. */
export const portalView = async (tx: Tx, ref: PortalRef, opts: { markRead?: boolean } = {}) => {
  const { booking: b, guest: g } = await loadBooking(tx, ref.propertyId, ref.bookingId);
  const [p] = await tx.select().from(properties).where(eq(properties.id, ref.propertyId));
  const lines = await tx
    .select({
      name: roomTypes.name,
      checkIn: bookingRooms.checkIn,
      checkOut: bookingRooms.checkOut,
    })
    .from(bookingRooms)
    .innerJoin(roomTypes, eq(roomTypes.id, bookingRooms.roomTypeId))
    .where(eq(bookingRooms.bookingId, b.id))
    .orderBy(asc(bookingRooms.checkIn));
  if (opts.markRead !== false) {
    await tx
      .update(chatMessages)
      .set({ readByGuestAt: new Date() })
      .where(
        and(
          eq(chatMessages.bookingId, b.id),
          eq(chatMessages.sender, "staff"),
          isNull(chatMessages.readByGuestAt),
        ),
      );
  }
  const messages = await tx
    .select()
    .from(chatMessages)
    .where(eq(chatMessages.bookingId, b.id))
    .orderBy(asc(chatMessages.id))
    .limit(500);
  const [review] = await tx
    .select({ token: guestReviews.token, submittedAt: guestReviews.submittedAt })
    .from(guestReviews)
    .where(eq(guestReviews.bookingId, b.id));
  const today = todayIn(p!.timezone);
  return {
    property: {
      name: p!.name,
      phone: p!.phone,
      email: p!.email,
      address: [p!.address, p!.city].filter(Boolean).join(", ") || null,
      checkInTime: p!.checkInTime,
      checkOutTime: p!.checkOutTime,
    },
    booking: {
      code: b.code,
      status: b.status,
      checkIn: b.checkIn,
      checkOut: b.checkOut,
      adults: b.adults,
      children: b.children,
      total: Number(b.totalPaisa),
      rooms: lines.map((l) => l.name),
    },
    guestFirstName: g.fullName.split(/\s+/)[0] ?? g.fullName,
    chatOpen: !chatClosed(b, today),
    // Staff names stay private on the public page.
    messages: messages.map((m) => ({
      id: m.id,
      sender: m.sender,
      body: m.body,
      createdAt: m.createdAt.toISOString(),
    })),
    reviewToken: review && !review.submittedAt ? review.token : null,
  };
};

export const sendGuestChat = async (tx: Tx, ref: PortalRef, body: string, now = new Date()) => {
  const text = cleanBody(body);
  const { booking: b } = await loadBooking(tx, ref.propertyId, ref.bookingId);
  const [p] = await tx.select().from(properties).where(eq(properties.id, ref.propertyId));
  if (chatClosed(b, todayIn(p!.timezone, now))) {
    throw new CommsError("chat_closed", "This conversation is closed. Please call the hotel.");
  }
  const [recent] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(chatMessages)
    .where(
      and(
        eq(chatMessages.bookingId, b.id),
        eq(chatMessages.sender, "guest"),
        gt(chatMessages.createdAt, new Date(now.getTime() - 10 * 60_000)),
      ),
    );
  if ((recent?.n ?? 0) >= GUEST_CHAT_BURST) {
    throw new CommsError("invalid_request", "Too many messages. Please wait a few minutes.");
  }
  const [m] = await tx
    .insert(chatMessages)
    .values({
      tenantId: ref.tenantId,
      propertyId: ref.propertyId,
      bookingId: b.id,
      sender: "guest",
      body: text,
    })
    .returning();
  await appendEvent(tx, {
    tenantId: ref.tenantId,
    propertyId: ref.propertyId,
    topic: CHAT_TOPIC,
    entityId: b.id,
    version: m!.id,
    actorUserId: null,
  });
  return { id: m!.id, sender: m!.sender, body: m!.body, createdAt: m!.createdAt.toISOString() };
};

/** Chat lines after `afterId` for one booking (the public page's live feed). */
export const chatLinesAfter = (tx: Tx, bookingId: string, afterId: number) =>
  tx
    .select({
      id: chatMessages.id,
      sender: chatMessages.sender,
      body: chatMessages.body,
      createdAt: chatMessages.createdAt,
    })
    .from(chatMessages)
    .where(and(eq(chatMessages.bookingId, bookingId), gt(chatMessages.id, afterId)))
    .orderBy(asc(chatMessages.id))
    .limit(100);

/** The latest chat line id of a booking, 0 when none. */
export const latestChatId = async (tx: Tx, bookingId: string) => {
  const [r] = await tx
    .select({ id: chatMessages.id })
    .from(chatMessages)
    .where(eq(chatMessages.bookingId, bookingId))
    .orderBy(desc(chatMessages.id))
    .limit(1);
  return r?.id ?? 0;
};
