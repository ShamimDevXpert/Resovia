import { and, asc, desc, eq, sql, type SQL } from "drizzle-orm";
import type { Tx } from "../client";
import { bookings, guestDocuments, guests, type GuestPreferences } from "../schema/bookings";
import { guestReviews, messageDeliveries } from "../schema/communication";
import { CommsError, type CommsActor } from "./common";

export type GuestListFilter = "all" | "returning" | "vip" | "in_house" | "upcoming";

/** Stays that count: everything except cancellations and no-shows. */
const COUNTED = sql`('tentative','confirmed','checked_in','checked_out')`;

/**
 * Guests who have stayed at (or booked) this property, with how often, when
 * last and how much. Guests live at the business level; the list is scoped to
 * the property through their bookings.
 */
export const listGuestProfiles = async (
  tx: Tx,
  propertyId: string,
  opts: { q?: string; filter?: GuestListFilter; limit?: number; offset?: number } = {},
) => {
  const stays = sql<number>`count(${bookings.id}) filter (where ${bookings.status} in ${COUNTED})`;
  const nights = sql<number>`coalesce(sum(${bookings.checkOut} - ${bookings.checkIn}) filter (where ${bookings.status} = 'checked_out'), 0)`;
  const spent = sql<string>`coalesce(sum(${bookings.totalPaisa}) filter (where ${bookings.status} = 'checked_out'), 0)`;
  const lastStay = sql<
    string | null
  >`max(${bookings.checkIn}) filter (where ${bookings.status} in ${COUNTED})`;
  const inHouse = sql<boolean>`bool_or(${bookings.status} = 'checked_in')`;
  const upcoming = sql<
    string | null
  >`min(${bookings.checkIn}) filter (where ${bookings.status} in ('tentative','confirmed'))`;
  const rating = sql<
    string | null
  >`(select round(avg(r.rating)::numeric, 1) from guest_reviews r where r.tenant_id = "guests"."tenant_id" and r.guest_id = "guests"."id" and r.property_id = ${propertyId} and r.rating is not null)`;

  const conds: (SQL | undefined)[] = [];
  if (opts.q?.trim()) {
    const q = `%${opts.q.trim().toLowerCase()}%`;
    conds.push(
      sql`(lower(${guests.fullName}) like ${q} or coalesce(${guests.phone}, '') like ${q} or lower(coalesce(${guests.email}, '')) like ${q})`,
    );
  }
  if (opts.filter === "vip") conds.push(eq(guests.isVip, true));
  const having: SQL[] = [];
  if (opts.filter === "returning") having.push(sql`${stays} >= 2`);
  if (opts.filter === "in_house") having.push(sql`${inHouse}`);
  if (opts.filter === "upcoming") having.push(sql`${upcoming} is not null`);

  const rows = await tx
    .select({
      id: guests.id,
      fullName: guests.fullName,
      phone: guests.phone,
      email: guests.email,
      nationality: guests.nationality,
      isVip: guests.isVip,
      stays,
      nights,
      spent,
      lastStay,
      upcoming,
      inHouse,
      rating,
    })
    .from(guests)
    .innerJoin(bookings, and(eq(bookings.guestId, guests.id), eq(bookings.propertyId, propertyId)))
    .where(conds.length ? and(...conds) : undefined)
    .groupBy(guests.id)
    .having(having.length ? and(...having) : undefined)
    .orderBy(sql`${lastStay} desc nulls last`, asc(guests.fullName))
    .limit(Math.min(opts.limit ?? 50, 200))
    .offset(opts.offset ?? 0);

  const [totals] = await tx
    .select({
      guests: sql<number>`count(distinct "guests"."id")::int`,
      vip: sql<number>`count(distinct "guests"."id") filter (where ${guests.isVip})::int`,
    })
    .from(guests)
    .innerJoin(bookings, and(eq(bookings.guestId, guests.id), eq(bookings.propertyId, propertyId)));
  const [returning] = await tx
    .execute(
      sql`
    select count(*)::int as n from (
      select b.guest_id from bookings b
      where b.property_id = ${propertyId} and b.status in ${COUNTED}
      group by b.guest_id having count(*) >= 2
    ) x`,
    )
    .then((r) => r.rows as { n: number }[]);

  return {
    totals: { guests: totals?.guests ?? 0, vip: totals?.vip ?? 0, returning: returning?.n ?? 0 },
    items: rows.map((r) => ({
      ...r,
      stays: Number(r.stays),
      nights: Number(r.nights),
      spent: Number(r.spent),
      rating: r.rating === null ? null : Number(r.rating),
    })),
  };
};

/** One guest: details, every stay at this property, reviews and messages sent. */
export const guestProfile = async (tx: Tx, propertyId: string, guestId: string) => {
  const [g] = await tx.select().from(guests).where(eq(guests.id, guestId));
  if (!g) throw new CommsError("not_found", "Guest not found.");
  const stayRows = await tx
    .select({
      id: bookings.id,
      code: bookings.code,
      status: bookings.status,
      source: bookings.source,
      checkIn: bookings.checkIn,
      checkOut: bookings.checkOut,
      total: bookings.totalPaisa,
      rooms: sql<
        string[]
      >`array(select rt.name from booking_rooms br join room_types rt on rt.id = br.room_type_id where br.booking_id = "bookings"."id" order by br.check_in)`,
    })
    .from(bookings)
    .where(and(eq(bookings.guestId, guestId), eq(bookings.propertyId, propertyId)))
    .orderBy(desc(bookings.checkIn));
  if (stayRows.length === 0) throw new CommsError("not_found", "Guest not found.");
  const reviews = await tx
    .select()
    .from(guestReviews)
    .where(and(eq(guestReviews.guestId, guestId), eq(guestReviews.propertyId, propertyId)))
    .orderBy(desc(guestReviews.submittedAt));
  const messages = await tx
    .select()
    .from(messageDeliveries)
    .where(
      and(eq(messageDeliveries.guestId, guestId), eq(messageDeliveries.propertyId, propertyId)),
    )
    .orderBy(desc(messageDeliveries.createdAt))
    .limit(30);
  const [docs] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(guestDocuments)
    .where(eq(guestDocuments.guestId, guestId));
  const counted = stayRows.filter((s) => !["cancelled", "no_show"].includes(s.status));
  const done = stayRows.filter((s) => s.status === "checked_out");
  const prefs = (g.preferences ?? {}) as GuestPreferences & { language?: "en" | "bn" };
  return {
    guest: {
      id: g.id,
      fullName: g.fullName,
      phone: g.phone,
      email: g.email,
      nationality: g.nationality,
      dateOfBirth: g.dateOfBirth,
      address: g.address,
      isVip: g.isVip,
      language: prefs.language ?? null,
      notes: prefs.notes ?? null,
      createdAt: g.createdAt.toISOString(),
    },
    stats: {
      stays: counted.length,
      nights: done.reduce(
        (s, b) => s + (Date.parse(b.checkOut) - Date.parse(b.checkIn)) / 86_400_000,
        0,
      ),
      spent: done.reduce((s, b) => s + Number(b.total), 0),
      cancelled: stayRows.length - counted.length,
      documents: docs?.n ?? 0,
    },
    stays: stayRows.map((s) => ({ ...s, total: Number(s.total) })),
    reviews: reviews
      .filter((r) => r.submittedAt)
      .map((r) => ({
        id: r.id,
        bookingId: r.bookingId,
        rating: r.rating!,
        comment: r.comment,
        reply: r.reply,
        isPublished: r.isPublished,
        submittedAt: r.submittedAt!.toISOString(),
      })),
    messages: messages.map((m) => ({
      id: m.id,
      kind: m.kind,
      channel: m.channel,
      status: m.status,
      to: m.toAddress,
      subject: m.subject,
      body: m.body,
      error: m.error,
      createdAt: m.createdAt.toISOString(),
      sentAt: m.sentAt?.toISOString() ?? null,
    })),
  };
};

export type GuestPatch = {
  fullName?: string;
  phone?: string | null;
  email?: string | null;
  nationality?: string | null;
  address?: string | null;
  isVip?: boolean;
  language?: "en" | "bn" | null;
  notes?: string | null;
};

export const updateGuestProfile = async (
  tx: Tx,
  _actor: CommsActor,
  propertyId: string,
  guestId: string,
  patch: GuestPatch,
) => {
  const [g] = await tx.select().from(guests).where(eq(guests.id, guestId));
  if (!g) throw new CommsError("not_found", "Guest not found.");
  const [link] = await tx
    .select({ id: bookings.id })
    .from(bookings)
    .where(and(eq(bookings.guestId, guestId), eq(bookings.propertyId, propertyId)))
    .limit(1);
  if (!link) throw new CommsError("not_found", "Guest not found.");
  if (patch.fullName !== undefined && !patch.fullName.trim()) {
    throw new CommsError("invalid_request", "A guest needs a name.");
  }
  const prefs = { ...(g.preferences ?? {}) } as GuestPreferences & { language?: "en" | "bn" };
  if (patch.language !== undefined) {
    if (patch.language) prefs.language = patch.language;
    else delete prefs.language;
  }
  if (patch.notes !== undefined) {
    if (patch.notes?.trim()) prefs.notes = patch.notes.trim().slice(0, 1000);
    else delete prefs.notes;
  }
  const [row] = await tx
    .update(guests)
    .set({
      fullName: patch.fullName?.trim() ?? g.fullName,
      phone: patch.phone === undefined ? g.phone : patch.phone?.trim() || null,
      email: patch.email === undefined ? g.email : patch.email?.trim().toLowerCase() || null,
      nationality:
        patch.nationality === undefined ? g.nationality : patch.nationality?.toUpperCase() || null,
      address: patch.address === undefined ? g.address : patch.address?.trim() || null,
      isVip: patch.isVip ?? g.isVip,
      preferences: prefs as GuestPreferences,
      updatedAt: new Date(),
    })
    .where(eq(guests.id, guestId))
    .returning();
  return { before: g, after: row! };
};
