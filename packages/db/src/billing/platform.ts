import type { PlanCode } from "@resovia/core";
import { isTermMonths, isoDay, quote, type TermMonths } from "@resovia/core/billing";
import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import type { Db, Tx } from "../client";
import { impersonationSessions, platformAuditLogs, subscriptions } from "../schema/index";
import { BillingError } from "./errors";
import { getPlan } from "./plans";
import { getSubscription } from "./subscription";

/* Every function here runs inside withUser({ userId: <platform admin> }):
   the platform tables and SECURITY DEFINER functions check app.is_platform_admin(). */

export type PlatformTenantRow = {
  tenant_id: string;
  name: string;
  slug: string;
  tenant_status: string;
  created_at: Date;
  plan_code: PlanCode | null;
  sub_status: "trial" | "active" | "past_due" | "cancelled" | null;
  term_months: number | null;
  billed_units: number | null;
  recurring_paisa: string | number | null;
  current_period_end: Date | null;
  trial_ends_at: Date | null;
  pending_plan_code: PlanCode | null;
  custom_features: string[] | null;
  oldest_open_due_at: Date | null;
  open_balance_paisa: string | number;
  owner_name: string | null;
  owner_email: string | null;
  property_count: number;
  property_types: string[];
};

const asDate = (v: unknown): Date | null => (v ? new Date(v as string) : null);

export async function platformTenants(tx: Tx): Promise<PlatformTenantRow[]> {
  const r = await tx.execute<PlatformTenantRow>(sql`select * from app.platform_tenants()`);
  return r.rows.map((row) => ({
    ...row,
    created_at: asDate(row.created_at)!,
    current_period_end: asDate(row.current_period_end),
    trial_ends_at: asDate(row.trial_ends_at),
    oldest_open_due_at: asDate(row.oldest_open_due_at),
  }));
}

export async function platformCollected(tx: Tx, since: Date) {
  const r = await tx.execute<{ month: string; collected_paisa: string; invoices: number }>(
    sql`select * from app.platform_collected(${since.toISOString()}::timestamptz)`,
  );
  return r.rows.map((x) => ({
    month: x.month,
    collectedPaisa: Number(x.collected_paisa),
    invoices: x.invoices,
  }));
}

export type PlanPriceInput = {
  pricePerUnitMonthPaisa: number;
  launchPricePerUnitMonthPaisa: number | null;
  launchEndsOn: string | null;
  activationFeePaisa: number;
  launchActivationFeePaisa: number | null;
  bookingCommissionBps: number;
  minUnits: number;
  maxUnits: number | null;
  discount6mBps: number;
  discount12mBps: number;
  isPublic: boolean;
};

export async function updatePlanPrices(tx: Tx, code: PlanCode, p: PlanPriceInput) {
  await tx.execute(
    sql`select app.platform_update_plan(${code}, ${p.pricePerUnitMonthPaisa}, ${p.launchPricePerUnitMonthPaisa},
      ${p.launchEndsOn}::date, ${p.activationFeePaisa}, ${p.launchActivationFeePaisa}, ${p.bookingCommissionBps},
      ${p.minUnits}, ${p.maxUnits}, ${p.discount6mBps}, ${p.discount12mBps}, ${p.isPublic})`,
  );
}

export async function writePlatformAudit(
  tx: Tx,
  row: {
    actorUserId: string;
    action: string;
    tenantId?: string | null;
    reason?: string | null;
    details?: unknown;
    ip?: string | null;
    userAgent?: string | null;
    requestId?: string | null;
  },
) {
  await tx.insert(platformAuditLogs).values({
    actorUserId: row.actorUserId,
    action: row.action,
    tenantId: row.tenantId ?? null,
    reason: row.reason ?? null,
    details: row.details ?? null,
    ip: row.ip ?? null,
    userAgent: row.userAgent ?? null,
    requestId: row.requestId ?? null,
  });
}

export async function listPlatformAudit(tx: Tx, opts: { tenantId?: string; limit?: number } = {}) {
  return tx
    .select()
    .from(platformAuditLogs)
    .where(opts.tenantId ? eq(platformAuditLogs.tenantId, opts.tenantId) : undefined)
    .orderBy(desc(platformAuditLogs.createdAt), desc(platformAuditLogs.id))
    .limit(opts.limit ?? 100);
}

/* ------------------------------------------------------------------ impersonation */

export const IMPERSONATION_MINUTES = 30;

export async function startImpersonation(
  tx: Tx,
  input: { adminUserId: string; tenantId: string; reason: string; ip?: string | null },
  now = new Date(),
) {
  const reason = input.reason.trim();
  if (reason.length < 10) {
    throw new BillingError("invalid_request", "Give a reason of at least 10 characters.");
  }
  // One live session per admin.
  await tx
    .update(impersonationSessions)
    .set({ endedAt: now })
    .where(
      and(
        eq(impersonationSessions.adminUserId, input.adminUserId),
        isNull(impersonationSessions.endedAt),
      ),
    );
  const [row] = await tx
    .insert(impersonationSessions)
    .values({
      adminUserId: input.adminUserId,
      tenantId: input.tenantId,
      reason,
      startedAt: now,
      expiresAt: new Date(now.getTime() + IMPERSONATION_MINUTES * 60_000),
      ip: input.ip ?? null,
    })
    .returning();
  return row!;
}

export async function activeImpersonation(
  tx: Tx,
  sessionId: string,
  adminUserId: string,
  now = new Date(),
) {
  const [row] = await tx
    .select()
    .from(impersonationSessions)
    .where(
      and(
        eq(impersonationSessions.id, sessionId),
        eq(impersonationSessions.adminUserId, adminUserId),
        isNull(impersonationSessions.endedAt),
        gt(impersonationSessions.expiresAt, now),
      ),
    );
  return row ?? null;
}

export async function endImpersonation(
  tx: Tx,
  sessionId: string,
  adminUserId: string,
  now = new Date(),
) {
  const [row] = await tx
    .update(impersonationSessions)
    .set({ endedAt: now })
    .where(
      and(
        eq(impersonationSessions.id, sessionId),
        eq(impersonationSessions.adminUserId, adminUserId),
        isNull(impersonationSessions.endedAt),
      ),
    )
    .returning();
  return row ?? null;
}

export async function listImpersonations(tx: Tx, opts: { tenantId?: string; limit?: number } = {}) {
  return tx
    .select()
    .from(impersonationSessions)
    .where(opts.tenantId ? eq(impersonationSessions.tenantId, opts.tenantId) : undefined)
    .orderBy(desc(impersonationSessions.startedAt))
    .limit(opts.limit ?? 50);
}

/* ------------------------------------------------------------------ admin plan override (tenant tx) */

export type AdminPlanInput = {
  planCode: PlanCode;
  units: number;
  termMonths: number;
  customFeatures?: string[];
  /** Required for Custom (no list price); otherwise priced from the plan. */
  recurringPaisa?: number | null;
  /** Comp or extend: the business is paid up to this day (end of day, Dhaka). */
  activeUntil?: string | null;
};

/**
 * Platform override of a tenant's plan: takes effect now, issues no invoice
 * (support deals, comps, Custom plans). Clears any scheduled change.
 */
export async function adminSetSubscription(tx: Tx, input: AdminPlanInput, now = new Date()) {
  if (!isTermMonths(input.termMonths)) {
    throw new BillingError("invalid_request", "Choose 1, 6 or 12 months.");
  }
  const term = input.termMonths as TermMonths;
  const sub = await getSubscription(tx, { lock: true });
  const plan = await getPlan(tx, input.planCode);
  let recurring = input.recurringPaisa ?? null;
  let unitPrice: number | null = null;
  if (plan.pricePerUnitMonthPaisa !== null) {
    const q = quote(plan, {
      units: input.units,
      termMonths: term,
      today: isoDay(now),
      includeActivation: false,
    });
    unitPrice = q.unitPricePaisa;
    recurring ??= q.subscriptionPaisa;
  } else if (recurring === null) {
    throw new BillingError("invalid_request", "Set the recurring amount for a Custom plan.");
  }
  let periodEnd = sub.currentPeriodEnd;
  let periodStart = sub.currentPeriodStart;
  let status = sub.status;
  if (input.activeUntil) {
    const [y, m, d] = input.activeUntil.split("-").map(Number);
    // 23:59:59 in Asia/Dhaka (UTC+6) on that day.
    periodEnd = new Date(Date.UTC(y!, m! - 1, d!, 17, 59, 59));
    if (periodEnd <= now) throw new BillingError("invalid_request", "Choose a future date.");
    periodStart = periodStart && sub.status === "active" ? periodStart : now;
    status = "active";
  }
  await tx
    .update(subscriptions)
    .set({
      planCode: input.planCode,
      billedUnits: Math.max(1, input.units),
      termMonths: term,
      unitPricePaisa: unitPrice,
      recurringPaisa: recurring ?? 0,
      customFeatures: input.customFeatures ?? sub.customFeatures,
      pendingPlanCode: null,
      pendingUnits: null,
      pendingTermMonths: null,
      currentPeriodStart: periodStart,
      currentPeriodEnd: periodEnd,
      status,
      version: sql`${subscriptions.version} + 1`,
      updatedAt: sql`now()`,
    })
    .where(eq(subscriptions.id, sub.id));
  return { before: sub, after: await getSubscription(tx) };
}

/** Tenants whose period ends before `before` (for the daily billing run). Owner/app db. */
export async function tenantsDueForRenewal(db: Db | Tx, before: Date): Promise<string[]> {
  const r = await db.execute<{ t: string }>(
    sql`select app.billing_tenants_due(${before.toISOString()}::timestamptz) as t`,
  );
  return r.rows.map((x) => x.t);
}
