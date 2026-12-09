import { normalizePhone } from "@resovia/core/messaging";
import {
  addDays,
  createGetAvailability,
  diffDays,
  eachDate,
  isIsoDate,
  todayIn,
  type IsoDate,
} from "@resovia/core/rates";
import {
  BOOKING_HORIZON_DAYS,
  checkSubdomain,
  defaultSiteContent,
  liveOffers,
  MAX_ONLINE_NIGHTS,
  MAX_ONLINE_ROOMS,
  normalizeDomain,
  normalizeSiteContent,
  siteUrl,
  slugifySubdomain,
  verificationRecord,
  type SiteContent,
} from "@resovia/core/website";
import { and, asc, eq, sql } from "drizzle-orm";
import { getDb, type Db, type Tx } from "../client";
import { createBooking } from "../bookings/create";
import { BookingError } from "../bookings/errors";
import { availabilityLoader } from "../rooms/availability-loader";
import { guests } from "../schema/bookings";
import { websites } from "../schema/communication";
import { promoCodes, roomTypes } from "../schema/rooms";
import { tenants } from "../schema/tenancy";
import { ensurePortalToken } from "./chat";
import { CommsError, loadProperty, newPublicToken, type CommsActor } from "./common";
import { publishedReviews } from "./reviews";

/** Bookings made on the website are created by this actor (no user). */
export const WEBSITE_ACTOR = "system:website";

const addressTaken = async (
  tx: Tx,
  kind: "subdomain" | "custom",
  value: string,
  websiteId: string | null,
) => {
  const res = await tx.execute(
    sql`select app.website_address_taken(${kind}, ${value}, ${websiteId}::uuid) as taken`,
  );
  return (res.rows[0] as { taken: boolean }).taken;
};

/** The property's website row, created with a free subdomain on first use. */
export const ensureWebsite = async (tx: Tx, actor: CommsActor, propertyId: string) => {
  const [found] = await tx.select().from(websites).where(eq(websites.propertyId, propertyId));
  if (found) return found;
  const p = await loadProperty(tx, propertyId);
  const [t] = await tx.select().from(tenants).where(eq(tenants.id, actor.tenantId));
  // One property (or the tenant's own slug): just the tenant slug. More: tenant-property.
  const tenantSlug = t?.slug ?? p.name;
  const base = slugifySubdomain(
    !p.slug || p.slug === "main" || p.slug === tenantSlug ? tenantSlug : `${tenantSlug}-${p.slug}`,
  );
  let subdomain = base;
  for (let n = 2; await addressTaken(tx, "subdomain", subdomain, null); n += 1) {
    subdomain = `${base.slice(0, 36)}-${n}`;
  }
  const [row] = await tx
    .insert(websites)
    .values({
      tenantId: actor.tenantId,
      propertyId,
      subdomain,
      domainToken: newPublicToken(),
      draft: defaultSiteContent(p.name),
      updatedBy: actor.userId,
    })
    .returning();
  return row!;
};

export type WebsiteRow = typeof websites.$inferSelect;

const describe = (w: WebsiteRow, rootDomain: string) => ({
  id: w.id,
  version: w.version,
  subdomain: w.subdomain,
  subdomainUrl: `https://${w.subdomain}.${rootDomain}`,
  customDomain: w.customDomain,
  domainVerified: w.domainVerifiedAt !== null,
  domainVerifiedAt: w.domainVerifiedAt?.toISOString() ?? null,
  domainCheckedAt: w.domainCheckedAt?.toISOString() ?? null,
  verification: w.customDomain ? verificationRecord(w.customDomain, w.domainToken) : null,
  url: siteUrl(
    { subdomain: w.subdomain, customDomain: w.customDomain, domainVerified: !!w.domainVerifiedAt },
    rootDomain,
  ),
  isLive: w.isLive,
  publishedAt: w.publishedAt?.toISOString() ?? null,
  hasUnpublishedChanges: !w.published || JSON.stringify(w.published) !== JSON.stringify(w.draft),
  updatedAt: w.updatedAt.toISOString(),
});

/** Everything the Website editor needs. */
export const getWebsiteAdmin = async (
  tx: Tx,
  actor: CommsActor,
  propertyId: string,
  rootDomain: string,
) => {
  const w = await ensureWebsite(tx, actor, propertyId);
  const p = await loadProperty(tx, propertyId);
  const types = await tx
    .select()
    .from(roomTypes)
    .where(and(eq(roomTypes.propertyId, propertyId), eq(roomTypes.isActive, true)))
    .orderBy(asc(roomTypes.sortOrder), asc(roomTypes.name));
  const promos = await tx
    .select({ code: promoCodes.code, isActive: promoCodes.isActive, validTo: promoCodes.validTo })
    .from(promoCodes)
    .where(eq(promoCodes.propertyId, propertyId));
  return {
    site: describe(w, rootDomain),
    draft: normalizeSiteContent(w.draft, p.name),
    property: { name: p.name, phone: p.phone, email: p.email, address: p.address, city: p.city },
    roomTypes: types.map((t) => ({
      id: t.id,
      name: t.name,
      description: t.description,
      baseRate: t.baseRatePaisa,
      maxOccupancy: t.maxOccupancy,
      amenities: t.amenities,
    })),
    promoCodes: promos.filter((x) => x.isActive).map((x) => x.code.toUpperCase()),
  };
};

const lockedSite = async (tx: Tx, propertyId: string) => {
  const [w] = await tx
    .select()
    .from(websites)
    .where(eq(websites.propertyId, propertyId))
    .for("update");
  if (!w) throw new CommsError("not_found", "Open the website editor first.");
  return w;
};

const bump = (actor: CommsActor, w: WebsiteRow) => ({
  version: w.version + 1,
  updatedBy: actor.userId,
  updatedAt: new Date(),
});

export const saveSiteDraft = async (
  tx: Tx,
  actor: CommsActor,
  propertyId: string,
  input: { content: unknown; expectedVersion?: number },
  rootDomain: string,
) => {
  await ensureWebsite(tx, actor, propertyId);
  const w = await lockedSite(tx, propertyId);
  if (input.expectedVersion !== undefined && input.expectedVersion !== w.version) {
    throw new CommsError("stale_version", "Someone else changed the website. Reload to see it.", {
      version: w.version,
    });
  }
  const p = await loadProperty(tx, propertyId);
  const draft = normalizeSiteContent(input.content, p.name);
  // Room entries must be this property's room types.
  const typeIds = new Set(
    (
      await tx
        .select({ id: roomTypes.id })
        .from(roomTypes)
        .where(eq(roomTypes.propertyId, propertyId))
    ).map((t) => t.id),
  );
  draft.rooms = draft.rooms.filter((r) => typeIds.has(r.roomTypeId));
  const [row] = await tx
    .update(websites)
    .set({ draft, ...bump(actor, w) })
    .where(eq(websites.id, w.id))
    .returning();
  return { before: w.draft, site: describe(row!, rootDomain), draft };
};

export const publishSite = async (
  tx: Tx,
  actor: CommsActor,
  propertyId: string,
  live: boolean,
  rootDomain: string,
) => {
  await ensureWebsite(tx, actor, propertyId);
  const w = await lockedSite(tx, propertyId);
  const [row] = await tx
    .update(websites)
    .set(
      live
        ? { published: w.draft, publishedAt: new Date(), isLive: true, ...bump(actor, w) }
        : { isLive: false, ...bump(actor, w) },
    )
    .where(eq(websites.id, w.id))
    .returning();
  return describe(row!, rootDomain);
};

export const setSubdomain = async (
  tx: Tx,
  actor: CommsActor,
  propertyId: string,
  raw: string,
  rootDomain: string,
) => {
  await ensureWebsite(tx, actor, propertyId);
  const w = await lockedSite(tx, propertyId);
  const subdomain = raw.trim().toLowerCase();
  const problem = checkSubdomain(subdomain);
  if (problem) throw new CommsError("address_invalid", subdomainText[problem], { problem });
  if (subdomain === w.subdomain) return describe(w, rootDomain);
  if (await addressTaken(tx, "subdomain", subdomain, w.id)) {
    throw new CommsError("address_taken", "That address is taken. Try another.");
  }
  const [row] = await tx
    .update(websites)
    .set({ subdomain, ...bump(actor, w) })
    .where(eq(websites.id, w.id))
    .returning();
  return describe(row!, rootDomain);
};

const subdomainText = {
  too_short: "Use at least 3 characters.",
  too_long: "Use at most 40 characters.",
  invalid:
    "Use lowercase letters, digits and single hyphens, starting and ending with a letter or digit.",
  reserved: "That name is reserved. Try another.",
} as const;

export const setCustomDomain = async (
  tx: Tx,
  actor: CommsActor,
  propertyId: string,
  raw: string | null,
  rootDomain: string,
) => {
  await ensureWebsite(tx, actor, propertyId);
  const w = await lockedSite(tx, propertyId);
  if (raw === null || raw.trim() === "") {
    const [row] = await tx
      .update(websites)
      .set({ customDomain: null, domainVerifiedAt: null, domainCheckedAt: null, ...bump(actor, w) })
      .where(eq(websites.id, w.id))
      .returning();
    return describe(row!, rootDomain);
  }
  const domain = normalizeDomain(raw);
  if (!domain) throw new CommsError("address_invalid", "Enter a domain like www.yourhotel.com.");
  if (domain === rootDomain || domain.endsWith(`.${rootDomain}`)) {
    throw new CommsError(
      "address_invalid",
      "Use your own domain; resovia.app addresses are set above.",
    );
  }
  if (domain === w.customDomain) return describe(w, rootDomain);
  if (await addressTaken(tx, "custom", domain, w.id)) {
    throw new CommsError("address_taken", "That domain is already connected to another site.");
  }
  const [row] = await tx
    .update(websites)
    .set({
      customDomain: domain,
      domainToken: newPublicToken(),
      domainVerifiedAt: null,
      domainCheckedAt: null,
      ...bump(actor, w),
    })
    .where(eq(websites.id, w.id))
    .returning();
  return describe(row!, rootDomain);
};

/** Records a DNS check done by the caller (the API looks up the TXT record). */
export const recordDomainCheck = async (
  tx: Tx,
  actor: CommsActor,
  propertyId: string,
  verified: boolean,
  rootDomain: string,
) => {
  const w = await lockedSite(tx, propertyId);
  if (!w.customDomain) throw new CommsError("invalid_request", "Add a domain first.");
  const now = new Date();
  const [row] = await tx
    .update(websites)
    .set({
      domainCheckedAt: now,
      domainVerifiedAt: verified ? (w.domainVerifiedAt ?? now) : null,
      ...bump(actor, w),
    })
    .where(eq(websites.id, w.id))
    .returning();
  return describe(row!, rootDomain);
};

export const domainToVerify = async (tx: Tx, propertyId: string) => {
  const [w] = await tx.select().from(websites).where(eq(websites.propertyId, propertyId));
  if (!w?.customDomain) throw new CommsError("invalid_request", "Add a domain first.");
  return verificationRecord(w.customDomain, w.domainToken);
};

/* ---------- public site ---------- */

export type SiteRef = { tenantId: string; propertyId: string; websiteId: string };

/** A live site by host part (SECURITY DEFINER lookup), or null. */
export const lookupWebsite = async (
  kind: "subdomain" | "custom",
  value: string,
  db: Db = getDb(),
): Promise<SiteRef | null> => {
  if (!/^[a-z0-9.-]{3,253}$/i.test(value)) return null;
  const res = await db.execute(sql`select * from app.find_website(${kind}, ${value})`);
  const r = res.rows[0] as Record<string, string> | undefined;
  return r
    ? { tenantId: r.tenant_id!, propertyId: r.property_id!, websiteId: r.website_id! }
    : null;
};

/** "From" price per room type: the lowest open nightly price over the next 30 nights. */
const fromPrices = async (tx: Tx, propertyId: string, today: IsoDate) => {
  const grid = await createGetAvailability(availabilityLoader(tx))(
    propertyId,
    today,
    addDays(today, 30),
  );
  return new Map(
    grid.map((g) => {
      const open = g.days.filter((d) => !d.closed);
      return [g.roomTypeId, open.length ? Math.min(...open.map((d) => d.price)) : null] as const;
    }),
  );
};

/**
 * What a public page renders: the published content (or the draft, for the
 * owner's preview), the property, the rooms on show and published reviews.
 */
export const publicSite = async (tx: Tx, propertyId: string, opts: { draft?: boolean } = {}) => {
  const [w] = await tx.select().from(websites).where(eq(websites.propertyId, propertyId));
  const p = await loadProperty(tx, propertyId);
  const raw = opts.draft ? w?.draft : w?.published;
  if (!raw) throw new CommsError("not_published", "This website is not published.");
  const content: SiteContent = normalizeSiteContent(raw, p.name);
  const today = todayIn(p.timezone);
  const types = await tx
    .select()
    .from(roomTypes)
    .where(and(eq(roomTypes.propertyId, propertyId), eq(roomTypes.isActive, true)))
    .orderBy(asc(roomTypes.sortOrder), asc(roomTypes.name));
  const prices = await fromPrices(tx, propertyId, today);
  const shown = (id: string) => content.rooms.find((r) => r.roomTypeId === id);
  const reviews = content.sections.some((s) => s.kind === "reviews" && s.visible)
    ? await publishedReviews(tx, propertyId)
    : { summary: null, items: [] };
  return {
    today,
    content: { ...content, offers: liveOffers(content.offers, today) },
    property: {
      name: p.name,
      type: p.type,
      address: p.address,
      city: p.city,
      phone: p.phone,
      email: p.email,
      checkInTime: p.checkInTime,
      checkOutTime: p.checkOutTime,
      vatBps: p.vatBps,
      serviceChargeBps: p.serviceChargeBps,
    },
    rooms: types
      .filter((t) => shown(t.id)?.visible !== false)
      .map((t) => {
        const s = shown(t.id);
        return {
          id: t.id,
          name: t.name,
          description:
            s?.description.en || s?.description.bn
              ? s.description
              : { en: t.description ?? "", bn: "" },
          imageUrls: s?.imageUrls ?? [],
          amenities: s?.amenities.length ? s.amenities : t.amenities,
          maxAdults: t.maxAdults,
          maxChildren: t.maxChildren,
          maxOccupancy: t.maxOccupancy,
          bedType: t.bedType,
          sizeSqm: t.sizeSqm,
          fromPrice: prices.get(t.id) ?? null,
        };
      }),
    reviews,
    isLive: w?.isLive ?? false,
  };
};

const checkStay = (today: IsoDate, checkIn: string, checkOut: string) => {
  if (!isIsoDate(checkIn) || !isIsoDate(checkOut) || checkOut <= checkIn) {
    throw new CommsError("invalid_request", "Departure must be after arrival.");
  }
  if (checkIn < today) throw new CommsError("invalid_request", "Arrival cannot be in the past.");
  if (diffDays(today, checkIn) > BOOKING_HORIZON_DAYS) {
    throw new CommsError("invalid_request", "We take online bookings up to a year ahead.");
  }
  if (diffDays(checkIn, checkOut) > MAX_ONLINE_NIGHTS) {
    throw new CommsError(
      "invalid_request",
      `Online bookings are up to ${MAX_ONLINE_NIGHTS} nights. Please contact us for longer stays.`,
    );
  }
};

/**
 * The booking engine's search: for each room type on show, whether it can be
 * booked for these dates and at what price. Uses getAvailability, so closed
 * dates, minimum stays, out-of-order rooms and existing bookings all count.
 */
export const searchStay = async (
  tx: Tx,
  propertyId: string,
  input: { checkIn: string; checkOut: string; adults: number; children: number },
) => {
  const site = await publicSite(tx, propertyId);
  const p = await loadProperty(tx, propertyId);
  const today = todayIn(p.timezone);
  checkStay(today, input.checkIn, input.checkOut);
  const grid = await createGetAvailability(availabilityLoader(tx))(
    propertyId,
    input.checkIn,
    input.checkOut,
  );
  const nights = eachDate(input.checkIn, input.checkOut);
  return {
    checkIn: input.checkIn,
    checkOut: input.checkOut,
    nights: nights.length,
    rooms: site.rooms.map((room) => {
      const days = grid.find((g) => g.roomTypeId === room.id)?.days ?? [];
      const closed = days.filter((d) => d.closed).map((d) => d.date);
      const minStay = days[0]?.minStay ?? 1;
      const free = days.length ? Math.min(...days.map((d) => d.free)) : 0;
      const nightlyRates = days.map((d) => d.price);
      const fits =
        input.adults <= room.maxAdults && input.adults + input.children <= room.maxOccupancy;
      const reason =
        closed.length > 0
          ? ("closed" as const)
          : nights.length < minStay
            ? ("min_stay" as const)
            : free < 1
              ? ("sold_out" as const)
              : null;
      return {
        ...room,
        available: reason === null,
        reason,
        free,
        minStay,
        closedNights: closed,
        nightlyRates,
        subtotal: nightlyRates.reduce((a, b) => a + b, 0),
        fitsParty: fits,
        roomsNeeded: fits
          ? 1
          : Math.ceil((input.adults + input.children) / Math.max(1, room.maxOccupancy)),
      };
    }),
  };
};

export type OnlineBookingInput = {
  checkIn: string;
  checkOut: string;
  rooms: { roomTypeId: string; adults: number; children: number }[];
  guest: { fullName: string; phone: string; email?: string | null; language?: "en" | "bn" };
  promoCode?: string | null;
  notes?: string | null;
};

/**
 * A guest books on the website. Goes through createBooking (room types locked,
 * closed dates and minimum stay checked, room assigned automatically, the GiST
 * constraint as the last guard) with source "website" and status confirmed,
 * and appends booking.created to the live feed so the calendar shows it at once.
 * Payment: pay at the property (no online payment yet).
 */
export const createOnlineBooking = async (
  tx: Tx,
  ref: { tenantId: string; propertyId: string },
  input: OnlineBookingInput,
  now = new Date(),
) => {
  const site = await publicSite(tx, ref.propertyId);
  const p = await loadProperty(tx, ref.propertyId);
  checkStay(todayIn(p.timezone, now), input.checkIn, input.checkOut);
  if (input.rooms.length === 0 || input.rooms.length > MAX_ONLINE_ROOMS) {
    throw new CommsError("invalid_request", `Book 1 to ${MAX_ONLINE_ROOMS} rooms online.`);
  }
  for (const r of input.rooms) {
    const room = site.rooms.find((x) => x.id === r.roomTypeId);
    if (!room) throw new CommsError("invalid_request", "That room is not offered online.");
    if (r.adults < 1 || r.adults > room.maxAdults || r.adults + r.children > room.maxOccupancy) {
      throw new CommsError("invalid_request", `${room.name} sleeps up to ${room.maxOccupancy}.`);
    }
  }
  const phone = normalizePhone(input.guest.phone);
  if (!phone) throw new CommsError("invalid_request", "Enter a valid mobile number.");
  const name = input.guest.fullName.trim();
  if (name.length < 2) throw new CommsError("invalid_request", "Enter your full name.");

  // A returning guest (same name and mobile) keeps one profile and stay history.
  const [existing] = await tx
    .select()
    .from(guests)
    .where(
      and(
        sql`lower(${guests.fullName}) = lower(${name})`,
        sql`regexp_replace(coalesce(${guests.phone}, ''), '[^0-9]', '', 'g') like ${`%${phone.slice(-10)}`}`,
      ),
    )
    .limit(1);
  if (existing && input.guest.email && !existing.email) {
    await tx
      .update(guests)
      .set({ email: input.guest.email.trim().toLowerCase() })
      .where(eq(guests.id, existing.id));
  }

  try {
    const created = await createBooking(
      tx,
      {
        propertyId: ref.propertyId,
        guest: existing
          ? { id: existing.id }
          : {
              fullName: name,
              phone,
              email: input.guest.email?.trim().toLowerCase() || null,
              preferences: (input.guest.language
                ? { language: input.guest.language }
                : {}) as never,
            },
        source: "website",
        status: "confirmed",
        notes: input.notes?.trim().slice(0, 500) || null,
        promoCode: input.promoCode?.trim() || null,
        rooms: input.rooms.map((r) => ({
          roomTypeId: r.roomTypeId,
          roomId: "auto" as const,
          checkIn: input.checkIn,
          checkOut: input.checkOut,
          adults: r.adults,
          children: r.children,
        })),
      },
      { tenantId: ref.tenantId, userId: WEBSITE_ACTOR, now },
    );
    const portalToken = await ensurePortalToken(tx, ref.tenantId, ref.propertyId, created.id);
    return { ...created, portalToken, payAtProperty: true };
  } catch (err) {
    if (err instanceof BookingError) {
      const code =
        err.code === "no_availability" || err.code === "room_unavailable"
          ? "sold_out"
          : err.code === "dates_closed"
            ? "closed"
            : err.code;
      throw new CommsError("booking_refused", err.message, {
        reason: code,
        ...(err.details as object | undefined),
      });
    }
    throw err;
  }
};

/** The site of a property for "View site" links, or null when none exists yet. */
export const siteOf = async (tx: Tx, propertyId: string) => {
  const [w] = await tx.select().from(websites).where(eq(websites.propertyId, propertyId));
  return w ?? null;
};
