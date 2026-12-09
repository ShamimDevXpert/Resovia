import { randomBytes } from "node:crypto";
import type { IsoDate } from "@resovia/core/rates";
import { eq } from "drizzle-orm";
import type { Tx } from "../client";
import { properties } from "../schema/tenancy";

export type CommsErrorCode =
  | "not_found"
  | "invalid_request"
  | "stale_version"
  | "template_invalid"
  | "address_taken"
  | "address_invalid"
  | "domain_unverified"
  | "not_published"
  | "chat_closed"
  | "review_closed"
  | "already_reviewed"
  | "booking_refused";

/** A rule refused the request. The API maps codes to HTTP statuses. */
export class CommsError extends Error {
  constructor(
    readonly code: CommsErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "CommsError";
  }
}

/** 24 URL-safe characters: guest portal, review and website domain tokens. */
export const newPublicToken = () => randomBytes(18).toString("base64url");
export const PUBLIC_TOKEN = /^[A-Za-z0-9_-]{24}$/;

/** Who acts. Public pages act as a named system actor, never a user. */
export type CommsActor = { tenantId: string; userId: string | null };

/** The instant of a local wall-clock time in a time zone (DST-safe for any zone). */
export const zonedInstant = (date: IsoDate, time: string, timeZone: string): Date => {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const [hh, mm] = time.split(":").map(Number) as [number, number];
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const offsetAt = (ms: number) => {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).formatToParts(new Date(ms));
    const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
    const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"));
    return asUtc - Math.floor(ms / 60_000) * 60_000;
  };
  const first = guess - offsetAt(guess);
  return new Date(guess - offsetAt(first));
};

/** "12 Dec 2026" / "১২ ডিসে, ২০২৬" for a YYYY-MM-DD date. */
export const formatStayDate = (date: IsoDate, locale: "en" | "bn"): string =>
  new Intl.DateTimeFormat(locale === "bn" ? "bn-BD" : "en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));

export const loadProperty = async (tx: Tx, propertyId: string) => {
  const [p] = await tx.select().from(properties).where(eq(properties.id, propertyId));
  if (!p) throw new CommsError("not_found", "Property not found.");
  return p;
};
