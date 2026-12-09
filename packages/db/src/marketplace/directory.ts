import {
  addDays,
  createGetAvailability,
  eachDate,
  todayIn,
  type IsoDate,
} from "@resovia/core/rates";
import { normalizeSiteContent } from "@resovia/core/website";
import { and, asc, eq, sql } from "drizzle-orm";
import { getDb, type Db, type Tx } from "../client";
import { loadProperty } from "../communication/common";
import { publishedReviews } from "../communication/reviews";
import { publicSite, searchStay } from "../communication/website";
import { availabilityLoader } from "../rooms/availability-loader";
import { websites } from "../schema/communication";
import { roomTypes } from "../schema/rooms";
import { listingSettings } from "./listings";
import type { ListingRef } from "./common";

export type DirectoryRow = ListingRef & {
  slug: string;
  name: string;
  type: string;
  city: string | null;
  area: string | null;
  rating: number | null;
  reviewCount: number;
};

/** Every listed property with a live site at an active business (SECURITY DEFINER, public facts). */
export const marketplaceDirectory = async (db: Db = getDb()): Promise<DirectoryRow[]> => {
  const res = await db.execute(sql`select * from app.marketplace_directory()`);
  return (res.rows as Record<string, unknown>[]).map((r) => ({
    tenantId: String(r.tenant_id),
    propertyId: String(r.property_id),
    slug: String(r.slug),
    name: String(r.name),
    type: String(r.type),
    city: (r.city as string | null) ?? null,
    area: (r.area as string | null) ?? null,
    rating: r.rating === null || r.rating === undefined ? null : Number(r.rating),
    reviewCount: Number(r.review_count ?? 0),
  }));
};

/** A listing by its address, or null when it is not (or no longer) listed. */
export const lookupListing = async (slug: string, db: Db = getDb()): Promise<ListingRef | null> => {
  if (!/^[a-z0-9-]{3,40}$/.test(slug)) return null;
  const res = await db.execute(sql`select * from app.marketplace_listing(${slug})`);
  const r = res.rows[0] as Record<string, string> | undefined;
  return r ? { tenantId: r.tenant_id!, propertyId: r.property_id! } : null;
};

export type StayQuery = { checkIn: IsoDate; checkOut: IsoDate; adults: number; children: number };

/**
 * What a search result card shows for one property: the cover photo, the
 * cheapest price and, with dates, whether the party fits and what it costs.
 * One availability run per property, under its own tenant.
 */
export const listingCard = async (tx: Tx, propertyId: string, q: StayQuery | null) => {
  const [w] = await tx
    .select({ published: websites.published })
    .from(websites)
    .where(eq(websites.propertyId, propertyId));
  const p = await loadProperty(tx, propertyId);
  const content = normalizeSiteContent(w?.published ?? {}, p.name);
  const shown = (id: string) => content.rooms.find((r) => r.roomTypeId === id)?.visible !== false;
  const types = (
    await tx
      .select()
      .from(roomTypes)
      .where(and(eq(roomTypes.propertyId, propertyId), eq(roomTypes.isActive, true)))
      .orderBy(asc(roomTypes.sortOrder), asc(roomTypes.name))
  ).filter((t) => shown(t.id));
  const today = todayIn(p.timezone);
  const from = q?.checkIn ?? today;
  const to = q?.checkOut ?? addDays(today, 30);
  const grid = await createGetAvailability(availabilityLoader(tx))(propertyId, from, to);
  const cover =
    content.heroImageUrl ??
    content.rooms.find((r) => r.imageUrls.length > 0)?.imageUrls[0] ??
    content.gallery[0] ??
    null;

  let fromPrice: number | null = null;
  let stayPrice: number | null = null;
  let available = false;
  if (!q) {
    const open = grid.flatMap((g) =>
      g.days.filter((d) => !d.closed && d.free > 0).map((d) => d.price),
    );
    fromPrice = open.length ? Math.min(...open) : null;
    available = open.length > 0;
  } else {
    const nights = eachDate(q.checkIn, q.checkOut).length;
    const party = q.adults + q.children;
    for (const t of types) {
      const days = grid.find((g) => g.roomTypeId === t.id)?.days ?? [];
      if (!days.length || days.some((d) => d.closed)) continue;
      if (nights < (days[0]?.minStay ?? 1)) continue;
      const free = Math.min(...days.map((d) => d.free));
      const roomsNeeded = Math.max(
        Math.ceil(party / Math.max(1, t.maxOccupancy)),
        Math.ceil(q.adults / Math.max(1, t.maxAdults)),
      );
      if (free < roomsNeeded || q.adults < roomsNeeded) continue;
      const subtotal = days.reduce((a, d) => a + d.price, 0) * roomsNeeded;
      const perNight = Math.min(...days.map((d) => d.price));
      available = true;
      stayPrice = stayPrice === null ? subtotal : Math.min(stayPrice, subtotal);
      fromPrice = fromPrice === null ? perNight : Math.min(fromPrice, perNight);
    }
    if (fromPrice === null) {
      const prices = grid.flatMap((g) => g.days.map((d) => d.price));
      fromPrice = prices.length ? Math.min(...prices) : null;
    }
  }
  return {
    cover,
    tagline: content.tagline,
    amenities: (content.amenities.length ? content.amenities : types.flatMap((t) => t.amenities))
      .filter((a, i, all) => all.indexOf(a) === i)
      .slice(0, 6),
    fromPrice,
    stayPrice,
    available,
    nights: q ? eachDate(q.checkIn, q.checkOut).length : null,
  };
};

/**
 * The property page: the published site (rooms, photos, reviews, policies),
 * the listing's payment options, and with dates the live availability per room.
 */
export const listingPage = async (tx: Tx, ref: ListingRef, q: StayQuery | null) => {
  const site = await publicSite(tx, ref.propertyId);
  const listing = await listingSettings(tx, ref.propertyId);
  const p = await loadProperty(tx, ref.propertyId);
  const availability = q ? await searchStay(tx, ref.propertyId, q) : null;
  return {
    today: site.today,
    property: {
      ...site.property,
      area: listing.area,
      timezone: p.timezone,
      roundingUnit: p.invoiceRoundingPaisa,
    },
    content: {
      tagline: site.content.tagline,
      heroImageUrl: site.content.heroImageUrl,
      gallery: site.content.gallery,
      amenities: site.content.amenities,
      sections: site.content.sections.filter(
        (s) => s.visible && (s.kind === "about" || s.kind === "location"),
      ),
      mapUrl: site.content.mapUrl,
      offers: site.content.offers,
    },
    rooms: site.rooms,
    // The marketplace always shows published reviews, whatever the site's own sections.
    reviews: await publishedReviews(tx, ref.propertyId),
    payment: {
      allowPartial: listing.allowPartial,
      depositBps: listing.depositBps,
    },
    availability,
  };
};
