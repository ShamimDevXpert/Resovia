import { DEFAULT_DEPOSIT_BPS, MAX_DEPOSIT_BPS, MIN_DEPOSIT_BPS } from "@resovia/core/marketplace";
import { eq } from "drizzle-orm";
import type { Tx } from "../client";
import { websites } from "../schema/communication";
import { marketplaceListings } from "../schema/marketplace";
import { loadProperty } from "../communication/common";
import { planCommission } from "./commission";
import { MarketplaceError } from "./common";

type Actor = { tenantId: string; userId: string };

export type ListingSettings = {
  isListed: boolean;
  area: string | null;
  depositBps: number;
  allowPartial: boolean;
};

const DEFAULTS: ListingSettings = {
  isListed: false,
  area: null,
  depositBps: DEFAULT_DEPOSIT_BPS,
  allowPartial: true,
};

/** A property's marketplace listing settings, with what it needs before it can go live. */
export const getListingAdmin = async (tx: Tx, propertyId: string) => {
  const [row] = await tx
    .select()
    .from(marketplaceListings)
    .where(eq(marketplaceListings.propertyId, propertyId));
  const [site] = await tx
    .select({ subdomain: websites.subdomain, isLive: websites.isLive })
    .from(websites)
    .where(eq(websites.propertyId, propertyId));
  const p = await loadProperty(tx, propertyId);
  const plan = await planCommission(tx);
  return {
    settings: row
      ? {
          isListed: row.isListed,
          area: row.area,
          depositBps: row.depositBps,
          allowPartial: row.allowPartial,
        }
      : DEFAULTS,
    listedAt: row?.listedAt?.toISOString() ?? null,
    city: p.city,
    slug: site?.subdomain ?? null,
    websiteLive: site?.isLive ?? false,
    /** Resovia's commission on marketplace bookings under the current plan. */
    commissionBps: plan.bps,
    planCode: plan.planCode,
  };
};

export const saveListing = async (
  tx: Tx,
  actor: Actor,
  propertyId: string,
  input: ListingSettings,
  now = new Date(),
) => {
  if (
    !Number.isInteger(input.depositBps) ||
    input.depositBps < MIN_DEPOSIT_BPS ||
    input.depositBps > MAX_DEPOSIT_BPS
  ) {
    throw new MarketplaceError("invalid_request", "Choose a partial payment between 10% and 90%.");
  }
  const area = input.area?.trim().slice(0, 80) || null;
  const before = await getListingAdmin(tx, propertyId);
  if (input.isListed) {
    if (!before.websiteLive) {
      throw new MarketplaceError(
        "website_not_live",
        "Publish your website first: the marketplace shows its photos, rooms and reviews.",
      );
    }
    if (!before.city) {
      throw new MarketplaceError("invalid_request", "Add the property's city in Settings first.");
    }
  }
  const listedAt = input.isListed
    ? before.settings.isListed && before.listedAt
      ? new Date(before.listedAt)
      : now
    : null;
  await tx
    .insert(marketplaceListings)
    .values({
      tenantId: actor.tenantId,
      propertyId,
      isListed: input.isListed,
      area,
      depositBps: input.depositBps,
      allowPartial: input.allowPartial,
      listedAt,
      updatedBy: actor.userId,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [marketplaceListings.tenantId, marketplaceListings.propertyId],
      set: {
        isListed: input.isListed,
        area,
        depositBps: input.depositBps,
        allowPartial: input.allowPartial,
        listedAt,
        updatedBy: actor.userId,
        updatedAt: now,
      },
    });
  return { before: before.settings, after: await getListingAdmin(tx, propertyId) };
};

/** Settings the booking flow reads (defaults when the row is missing). */
export const listingSettings = async (tx: Tx, propertyId: string): Promise<ListingSettings> => {
  const [row] = await tx
    .select()
    .from(marketplaceListings)
    .where(eq(marketplaceListings.propertyId, propertyId));
  return row
    ? {
        isListed: row.isListed,
        area: row.area,
        depositBps: row.depositBps,
        allowPartial: row.allowPartial,
      }
    : DEFAULTS;
};
