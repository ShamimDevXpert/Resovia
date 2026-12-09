import type { HrMode } from "@resovia/core/staff";
import { todayIn, type IsoDate } from "@resovia/core/rates";
import { and, eq, sql } from "drizzle-orm";
import type { Tx } from "../client";
import { hrSettings } from "../schema/staff";
import { properties } from "../schema/tenancy";

/** A Team & HR write the rules refused. The API maps `code` to a status. */
export type StaffErrorCode =
  | "not_found"
  | "invalid_request"
  | "stale_version"
  | "full_hr_off"
  | "full_hr_locked"
  | "correction_required"
  | "future_date"
  | "already_decided"
  | "own_request"
  | "leave_overlap"
  | "insufficient_balance"
  | "role_refused"
  | "duplicate"
  | "self_check_in_off"
  | "no_profile"
  | "location_required"
  | "outside_fence"
  | "already_checked_in"
  | "not_checked_in"
  | "day_marked";

export class StaffError extends Error {
  readonly code: StaffErrorCode;
  readonly details?: unknown;
  constructor(code: StaffErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = "StaffError";
    this.code = code;
    this.details = details;
  }
}

/** Who is acting, and what their role lets them do beyond staff:write. */
export type StaffActor = {
  tenantId: string;
  userId: string;
  /** staff:approve: leave and corrections, the Easy / Full HR switch. */
  canApprove: boolean;
  /** staff:payroll: salaries and payroll export. */
  canPayroll: boolean;
  /** The owner role ("*"): may approve their own requests and assign the owner role. */
  isOwner: boolean;
  /** Whether the plan includes Full HR (hr_full). */
  fullHrFeature: boolean;
};

export type HrContext = {
  propertyId: string;
  timeZone: string;
  /** Today's date in the property's time zone. */
  today: IsoDate;
  /** The stored setting. */
  mode: HrMode;
  /** What applies: Full HR needs both the setting and the plan feature. */
  effectiveMode: HrMode;
};

export const hrContext = async (
  tx: Tx,
  actor: Pick<StaffActor, "fullHrFeature">,
  propertyId: string,
  now: Date = new Date(),
): Promise<HrContext> => {
  const [p] = await tx
    .select({ timezone: properties.timezone, mode: hrSettings.mode })
    .from(properties)
    .leftJoin(
      hrSettings,
      and(eq(hrSettings.propertyId, properties.id), eq(hrSettings.tenantId, properties.tenantId)),
    )
    .where(eq(properties.id, propertyId));
  if (!p) throw new StaffError("not_found", "Property not found.");
  const mode: HrMode = p.mode ?? "easy";
  return {
    propertyId,
    timeZone: p.timezone,
    today: todayIn(p.timezone, now),
    mode,
    effectiveMode: mode === "full" && actor.fullHrFeature ? "full" : "easy",
  };
};

/** Shifts, schedule, leave requests and payroll need Full HR. */
export const requireFullHr = (ctx: HrContext) => {
  if (ctx.effectiveMode !== "full") {
    throw new StaffError("full_hr_off", "Switch Team & HR to Full HR to use this.");
  }
};

export const setHrMode = async (
  tx: Tx,
  actor: StaffActor,
  propertyId: string,
  mode: HrMode,
): Promise<{ before: HrMode; after: HrMode }> => {
  if (mode === "full" && !actor.fullHrFeature) {
    throw new StaffError("full_hr_locked", "Full HR is not part of your plan.");
  }
  const ctx = await hrContext(tx, actor, propertyId);
  await tx
    .insert(hrSettings)
    .values({ tenantId: actor.tenantId, propertyId, mode, updatedBy: actor.userId })
    .onConflictDoUpdate({
      target: [hrSettings.tenantId, hrSettings.propertyId],
      set: { mode, updatedBy: actor.userId, updatedAt: sql`now()` },
    });
  return { before: ctx.mode, after: mode };
};

/** Maps Postgres constraint errors raised by Team & HR writes to StaffError. */
export const mapPgError = (err: unknown): never => {
  const e = err as {
    code?: string;
    constraint?: string;
    cause?: { code?: string; constraint?: string };
  };
  const code = e.code ?? e.cause?.code;
  const constraint = e.constraint ?? e.cause?.constraint ?? "";
  if (code === "23P01" && constraint.startsWith("leave_requests")) {
    throw new StaffError("leave_overlap", "This person already has leave on some of these days.");
  }
  if (code === "23505") {
    throw new StaffError("duplicate", "That name or code is already in use.", { constraint });
  }
  if (code === "23514" || code === "23503") {
    throw new StaffError("invalid_request", "Some values are not allowed.", { constraint });
  }
  throw err;
};

/** Run a write and turn known constraint errors into StaffError. */
export const guarded = async <T>(fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof StaffError) throw err;
    return mapPgError(err);
  }
};
