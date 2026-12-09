import { openBusinessDate } from "@resovia/core/night-audit";
import { eq, sql } from "drizzle-orm";
import type { Tx } from "../client";
import { CashboxError } from "../cashbox/errors";
import { BookingError } from "../bookings/errors";
import { documentCounters } from "../schema/folios";
import { properties } from "../schema/tenancy";

/** A write the inventory, expense, service or meal rules refused. The API maps `code` to a status. */
export type OpsErrorCode =
  | "not_found"
  | "invalid_request"
  | "stale_version"
  | "transition_refused"
  | "insufficient_stock"
  | "duplicate"
  | "in_use"
  | "already_void"
  | "already_reversed"
  | "session_closed"
  | "cashbox_not_open"
  | "insufficient_cash"
  | "folio_closed"
  | "not_in_house";

export class OpsError extends Error {
  readonly code: OpsErrorCode;
  readonly details?: unknown;
  constructor(code: OpsErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = "OpsError";
    this.code = code;
    this.details = details;
  }
}

export type OpsActor = { tenantId: string; userId: string; now?: Date };

export const checkVersion = (row: { version: number }, expected?: number | null) => {
  if (expected != null && expected !== row.version)
    throw new OpsError(
      "stale_version",
      "Someone else changed this just now. Refresh and try again.",
      {
        version: row.version,
      },
    );
};

/** Next number for a document kind at the property, serialised by the counter row lock. */
export const nextNumber = async (
  tx: Tx,
  actor: OpsActor,
  propertyId: string,
  kind: "purchase_order" | "expense" | "service_order",
): Promise<number> => {
  const [row] = await tx
    .insert(documentCounters)
    .values({ tenantId: actor.tenantId, propertyId, kind, lastValue: 1 })
    .onConflictDoUpdate({
      target: [documentCounters.tenantId, documentCounters.propertyId, documentCounters.kind],
      set: { lastValue: sql`${documentCounters.lastValue} + 1` },
    })
    .returning({ value: documentCounters.lastValue });
  return row!.value;
};

/** The property's open business date (calendar date until the first night audit) and time zone. */
export const propertyDay = async (tx: Tx, propertyId: string, now = new Date()) => {
  const [p] = await tx
    .select({
      timezone: properties.timezone,
      businessDate: properties.businessDate,
      serviceChargeBps: properties.serviceChargeBps,
      vatBps: properties.vatBps,
      name: properties.name,
    })
    .from(properties)
    .where(eq(properties.id, propertyId));
  if (!p) throw new OpsError("not_found", "Property not found.");
  return {
    timeZone: p.timezone,
    today: openBusinessDate({ businessDate: p.businessDate, timeZone: p.timezone, now }),
    rates: { serviceChargeBps: p.serviceChargeBps, vatBps: p.vatBps },
    name: p.name,
  };
};

/** Cashbox and folio errors in this module's vocabulary. */
export const asOpsError = (err: unknown): never => {
  if (err instanceof CashboxError) {
    if (err.code === "cashbox_not_open")
      throw new OpsError("cashbox_not_open", "Open the cashbox first.", err.details);
    if (err.code === "session_closed")
      throw new OpsError("session_closed", err.message, err.details);
    if (err.code === "insufficient_cash")
      throw new OpsError("insufficient_cash", err.message, err.details);
    if (err.code === "already_reversed")
      throw new OpsError("already_reversed", err.message, err.details);
    if (err.code === "not_found") throw new OpsError("not_found", err.message, err.details);
    throw new OpsError("invalid_request", err.message, err.details);
  }
  if (err instanceof BookingError) {
    if (err.code === "folio_closed") throw new OpsError("folio_closed", err.message, err.details);
    if (err.code === "not_found") throw new OpsError("not_found", err.message, err.details);
    if (err.code === "already_reversed")
      throw new OpsError("already_reversed", err.message, err.details);
    throw new OpsError("invalid_request", err.message, err.details);
  }
  throw err;
};

/** Walks drizzle's error causes for a Postgres constraint name. */
export const constraintOf = (err: unknown): string | undefined => {
  for (let e = err as { constraint?: string; cause?: unknown } | undefined; e;) {
    if (typeof e.constraint === "string") return e.constraint;
    e = e.cause as typeof e;
  }
  return undefined;
};

export const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
