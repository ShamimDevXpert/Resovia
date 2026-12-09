import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { FEATURES } from "@resovia/core";
import { billingStatus, summariseMrr, monthlyRecurring, TERM_MONTHS } from "@resovia/core/billing";
import {
  adminSetSubscription,
  endImpersonation,
  ensureRenewalInvoice,
  getDb,
  getSubscription,
  IMPERSONATION_MINUTES,
  listBillingInvoices,
  listImpersonations,
  listPlans,
  listPlatformAudit,
  markInvoicePaidManually,
  platformCollected,
  platformTenants,
  schema,
  startImpersonation,
  tenantsDueForRenewal,
  updatePlanPrices,
  voidInvoice,
  withTenant,
  withUser,
  type PlatformTenantRow,
  type Tx,
} from "@resovia/db";
import { desc, eq, inArray } from "drizzle-orm";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import { createHash, timingSafeEqual } from "node:crypto";
import { ApiError } from "../lib/errors";
import { audit, idempotency, IMPERSONATION_COOKIE, requireAuth } from "../middleware";
import type { AppEnv } from "../types";
import {
  BillingInvoiceSchema,
  BillingSubscriptionSchema,
  PlanPriceSchema,
  runBilling,
  toInvoiceJson,
  toPlanJson,
  toSubscriptionJson,
} from "./billing";
import { PlanCodeSchema, errorResponses } from "./schemas";

/* ---------- guards ---------- */

/** 404 for anyone who is not a platform super-admin (the area does not exist for them). */
export const requirePlatformAdmin = createMiddleware<AppEnv>(async (c, next) => {
  const user = c.get("user");
  if (!user) throw new ApiError(401, "unauthenticated", "Sign in to continue.");
  if (!user.isPlatformAdmin) throw new ApiError(404, "not_found", "No such endpoint.");
  await next();
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * For writes on one tenant: run idempotency and the tenant audit trail against
 * that tenant, with the platform admin as the actor, so the business sees what
 * Resovia changed.
 */
const asTargetTenant = createMiddleware<AppEnv>(async (c, next) => {
  const tenantId = c.req.param("tenantId") ?? "";
  if (!UUID.test(tenantId)) throw new ApiError(400, "bad_tenant", "Invalid tenant id.");
  const user = c.get("user")!;
  const [exists] = await withTenant({ tenantId, userId: user.id }, (tx) =>
    tx
      .select({ id: schema.tenants.id })
      .from(schema.tenants)
      .where(eq(schema.tenants.id, tenantId)),
  );
  if (!exists) throw new ApiError(404, "tenant_not_found", "No such business.");
  c.set("tenant", {
    tenantId,
    userId: user.id,
    membershipId: "platform",
    role: "owner",
    permissions: [],
    propertyIds: null,
    propertyId: null,
    subscription: { planCode: "starter" },
    features: new Set(),
    billing: { state: "active", readOnly: false, dueSince: null, graceEndsAt: null },
    impersonation: null,
  });
  c.set("tx", (fn) => withTenant({ tenantId, userId: user.id }, fn));
  await next();
});

const asAdmin = <T>(
  c: { get: (k: "user") => AppEnv["Variables"]["user"] },
  fn: (tx: Tx) => Promise<T>,
) => withUser({ userId: c.get("user")!.id }, fn);

const requestMeta = (c: {
  req: { header: (n: string) => string | undefined };
  get: (k: "requestId") => string;
}) => ({
  ip: c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
  userAgent: c.req.header("user-agent") ?? null,
  requestId: c.get("requestId"),
});

/* ---------- shapes ---------- */

const Paisa = z.number().int();
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const State = z.enum(["trial", "active", "grace", "read_only", "cancelled"]);

const TenantRowSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    slug: z.string(),
    createdAt: z.string(),
    planCode: PlanCodeSchema.nullable(),
    subscriptionStatus: z.string().nullable(),
    state: State,
    termMonths: z.number().int().nullable(),
    billedUnits: z.number().int().nullable(),
    recurringPaisa: Paisa,
    mrrPaisa: Paisa,
    currentPeriodEnd: z.string().nullable(),
    trialEndsAt: z.string().nullable(),
    pendingPlanCode: PlanCodeSchema.nullable(),
    openBalancePaisa: Paisa,
    dueSince: z.string().nullable(),
    graceEndsAt: z.string().nullable(),
    ownerName: z.string().nullable(),
    ownerEmail: z.string().nullable(),
    propertyCount: z.number().int(),
    propertyTypes: z.array(z.string()),
  })
  .openapi("PlatformTenant");
type TenantRow = z.infer<typeof TenantRowSchema>;

function toTenantRow(r: PlatformTenantRow, now: Date): TenantRow {
  const status = r.sub_status
    ? billingStatus({
        status: r.sub_status,
        trialEndsAt: r.trial_ends_at,
        currentPeriodEnd: r.current_period_end,
        oldestOpenDueAt: r.oldest_open_due_at,
        now,
      })
    : { state: "cancelled" as const, dueSince: null, graceEndsAt: null, readOnly: true };
  const recurring = Number(r.recurring_paisa ?? 0);
  return {
    id: r.tenant_id,
    name: r.name,
    slug: r.slug,
    createdAt: r.created_at.toISOString(),
    planCode: r.plan_code,
    subscriptionStatus: r.sub_status,
    state: status.state,
    termMonths: r.term_months,
    billedUnits: r.billed_units,
    recurringPaisa: recurring,
    mrrPaisa: r.plan_code
      ? monthlyRecurring({
          planCode: r.plan_code,
          state: status.state,
          recurringPaisa: recurring,
          termMonths: r.term_months ?? 1,
        })
      : 0,
    currentPeriodEnd: iso(r.current_period_end),
    trialEndsAt: iso(r.trial_ends_at),
    pendingPlanCode: r.pending_plan_code,
    openBalancePaisa: Number(r.open_balance_paisa ?? 0),
    dueSince: iso(status.dueSince),
    graceEndsAt: iso(status.graceEndsAt),
    ownerName: r.owner_name,
    ownerEmail: r.owner_email,
    propertyCount: r.property_count,
    propertyTypes: r.property_types ?? [],
  };
}

const loadTenants = async (c: Parameters<typeof asAdmin>[0], now = new Date()) =>
  (await asAdmin(c, (tx) => platformTenants(tx))).map((r) => toTenantRow(r, now));

const AuditSchema = z.object({
  id: z.number().int(),
  actorUserId: z.string(),
  actorName: z.string().nullable(),
  action: z.string(),
  tenantId: z.uuid().nullable(),
  tenantName: z.string().nullable(),
  reason: z.string().nullable(),
  details: z.unknown(),
  ip: z.string().nullable(),
  createdAt: z.string(),
});

const ok = <T extends z.ZodType>(s: T, description = "OK") => ({
  content: { "application/json": { schema: s } },
  description,
});
const json = <T extends z.ZodType>(s: T) => ({
  body: { content: { "application/json": { schema: s } }, required: true },
});
const TenantParams = z.object({
  tenantId: z.uuid().openapi({ param: { name: "tenantId", in: "path" } }),
});
const Reason = z.string().trim().min(10, "Give a reason of at least 10 characters.").max(500);

/* ---------- routes ---------- */

export const admin = new OpenAPIHono<AppEnv>();
admin.use("/admin/*", requireAuth, requirePlatformAdmin);

admin.openapi(
  createRoute({
    method: "get",
    path: "/admin/overview",
    tags: ["Platform admin"],
    summary: "MRR, ARR, businesses by billing state, MRR by plan, collected per month, sign-ups",
    responses: {
      200: ok(
        z.object({
          mrrPaisa: Paisa,
          arrPaisa: Paisa,
          atRiskPaisa: Paisa,
          openBalancePaisa: Paisa,
          tenants: z.number().int(),
          counts: z.record(z.string(), z.number().int()),
          byPlan: z.array(
            z.object({ planCode: PlanCodeSchema, tenants: z.number().int(), mrrPaisa: Paisa }),
          ),
          collected: z.array(
            z.object({ month: z.string(), collectedPaisa: Paisa, invoices: z.number().int() }),
          ),
          signups: z.array(z.object({ month: z.string(), tenants: z.number().int() })),
          attention: z.array(TenantRowSchema),
        }),
      ),
      ...errorResponses,
    },
  }),
  async (c) => {
    const now = new Date();
    const rows = await loadTenants(c, now);
    const summary = summariseMrr(
      rows
        .filter((r) => r.planCode)
        .map((r) => ({
          planCode: r.planCode!,
          state: r.state,
          recurringPaisa: r.recurringPaisa,
          termMonths: r.termMonths ?? 1,
        })),
    );
    const since = new Date(Date.UTC(now.getUTCFullYear() - 1, now.getUTCMonth(), 1));
    const collected = await asAdmin(c, (tx) => platformCollected(tx, since));
    const signupMap = new Map<string, number>();
    for (const r of rows) {
      const month = r.createdAt.slice(0, 7);
      if (new Date(r.createdAt) >= since) signupMap.set(month, (signupMap.get(month) ?? 0) + 1);
    }
    return c.json(
      {
        mrrPaisa: summary.mrrPaisa,
        arrPaisa: summary.arrPaisa,
        atRiskPaisa: summary.atRiskPaisa,
        openBalancePaisa: rows.reduce((a, r) => a + r.openBalancePaisa, 0),
        tenants: rows.length,
        counts: summary.counts,
        byPlan: summary.byPlan,
        collected,
        signups: [...signupMap.entries()].sort().map(([month, tenants]) => ({ month, tenants })),
        attention: rows
          .filter((r) => r.state === "grace" || r.state === "read_only")
          .sort((a, b) => (a.dueSince ?? "").localeCompare(b.dueSince ?? "")),
      },
      200,
    );
  },
);

admin.openapi(
  createRoute({
    method: "get",
    path: "/admin/tenants",
    tags: ["Platform admin"],
    summary: "Every business with its plan, billing state, MRR and owner",
    request: {
      query: z.object({
        q: z.string().max(100).optional(),
        state: State.optional(),
        plan: PlanCodeSchema.optional(),
      }),
    },
    responses: { 200: ok(z.array(TenantRowSchema)), ...errorResponses },
  }),
  async (c) => {
    const { q, state, plan } = c.req.valid("query");
    const needle = q?.trim().toLowerCase();
    const rows = (await loadTenants(c)).filter(
      (r) =>
        (!state || r.state === state) &&
        (!plan || r.planCode === plan) &&
        (!needle ||
          r.name.toLowerCase().includes(needle) ||
          r.slug.includes(needle) ||
          (r.ownerEmail ?? "").toLowerCase().includes(needle)),
    );
    return c.json(rows, 200);
  },
);

admin.openapi(
  createRoute({
    method: "get",
    path: "/admin/tenants/{tenantId}",
    tags: ["Platform admin"],
    summary: "One business: subscription, invoices, its audit trail and support sessions",
    request: { params: TenantParams },
    responses: {
      200: ok(
        z.object({
          tenant: TenantRowSchema,
          subscription: BillingSubscriptionSchema.nullable(),
          invoices: z.array(BillingInvoiceSchema),
          activity: z.array(
            z.object({
              id: z.number().int(),
              action: z.string(),
              actorUserId: z.string().nullable(),
              entity: z.string(),
              createdAt: z.string(),
            }),
          ),
          platformAudit: z.array(AuditSchema),
          impersonations: z.array(
            z.object({
              id: z.uuid(),
              adminUserId: z.string(),
              reason: z.string(),
              startedAt: z.string(),
              endedAt: z.string().nullable(),
              expiresAt: z.string(),
            }),
          ),
        }),
      ),
      ...errorResponses,
    },
  }),
  async (c) => {
    const { tenantId } = c.req.valid("param");
    const tenant = (await loadTenants(c)).find((t) => t.id === tenantId);
    if (!tenant) throw new ApiError(404, "tenant_not_found", "No such business.");
    const adminId = c.get("user")!.id;
    const inside = await withTenant({ tenantId, userId: adminId }, async (tx) => ({
      sub: await getSubscription(tx).catch(() => null),
      invoices: await listBillingInvoices(tx, { limit: 50 }),
      activity: await tx
        .select()
        .from(schema.auditLogs)
        .orderBy(desc(schema.auditLogs.createdAt))
        .limit(25),
    }));
    const [audits, sessions] = await asAdmin(
      c,
      async (tx) =>
        [
          await listPlatformAudit(tx, { tenantId, limit: 50 }),
          await listImpersonations(tx, { tenantId, limit: 20 }),
        ] as const,
    );
    const names = await actorNames(audits.map((a) => a.actorUserId));
    return c.json(
      {
        tenant,
        subscription: inside.sub ? toSubscriptionJson(inside.sub) : null,
        invoices: inside.invoices.map(toInvoiceJson),
        activity: inside.activity.map((a) => ({
          id: a.id,
          action: a.action,
          actorUserId: a.actorUserId,
          entity: a.entity,
          createdAt: a.createdAt.toISOString(),
        })),
        platformAudit: audits.map((a) => toAuditJson(a, names, tenant.name)),
        impersonations: sessions.map((s) => ({
          id: s.id,
          adminUserId: s.adminUserId,
          reason: s.reason,
          startedAt: s.startedAt.toISOString(),
          endedAt: iso(s.endedAt),
          expiresAt: s.expiresAt.toISOString(),
        })),
      },
      200,
    );
  },
);

async function actorNames(ids: string[]) {
  const unique = [...new Set(ids)];
  if (!unique.length) return new Map<string, string>();
  const rows = await getDb()
    .select({ id: schema.user.id, name: schema.user.name })
    .from(schema.user)
    .where(inArray(schema.user.id, unique));
  return new Map(rows.map((r) => [r.id, r.name]));
}

type AuditRow = typeof schema.platformAuditLogs.$inferSelect;
const toAuditJson = (a: AuditRow, names: Map<string, string>, tenantName: string | null) => ({
  id: a.id,
  actorUserId: a.actorUserId,
  actorName: names.get(a.actorUserId) ?? null,
  action: a.action,
  tenantId: a.tenantId,
  tenantName,
  reason: a.reason,
  details: a.details,
  ip: a.ip,
  createdAt: a.createdAt.toISOString(),
});

const SubscriptionOverride = z
  .object({
    planCode: PlanCodeSchema,
    units: z.number().int().min(1).max(100_000),
    termMonths: z.union(
      TERM_MONTHS.map((n) => z.literal(n)) as [z.ZodLiteral<1>, z.ZodLiteral<6>, z.ZodLiteral<12>],
    ),
    customFeatures: z.array(z.enum(FEATURES)).max(FEATURES.length).optional(),
    recurringPaisa: z.number().int().min(0).nullable().optional(),
    activeUntil: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable()
      .optional(),
    reason: Reason,
  })
  .openapi("PlatformPlanChange");

// Writes on one business: idempotent and written to that business's own audit trail too.
for (const path of [
  "/admin/tenants/:tenantId/subscription",
  "/admin/tenants/:tenantId/invoices/*",
  "/admin/tenants/:tenantId/impersonate",
]) {
  admin.use(path, asTargetTenant, idempotency, audit);
}

admin.openapi(
  createRoute({
    method: "post",
    path: "/admin/tenants/{tenantId}/subscription",
    tags: ["Platform admin"],
    summary: "Change a business's plan now (no invoice): support deals, comps and Custom plans",
    request: { params: TenantParams, ...json(SubscriptionOverride) },
    responses: { 200: ok(BillingSubscriptionSchema), ...errorResponses },
  }),
  async (c) => {
    const { reason, ...input } = c.req.valid("json");
    const { tenantId } = c.req.valid("param");
    const r = await runBilling(() => c.var.tx((tx) => adminSetSubscription(tx, input)));
    const before = {
      planCode: r.before.planCode,
      units: r.before.billedUnits,
      term: r.before.termMonths,
    };
    const after = {
      planCode: r.after.planCode,
      units: r.after.billedUnits,
      term: r.after.termMonths,
      activeUntil: input.activeUntil ?? null,
    };
    await asAdmin(c, (tx) =>
      tx.insert(schema.platformAuditLogs).values({
        actorUserId: c.get("user")!.id,
        action: "tenant.plan_changed",
        tenantId,
        reason,
        details: { before, after },
        ...requestMeta(c),
      }),
    );
    c.set("audit", {
      action: "platform.plan_changed",
      entity: "subscription",
      entityId: r.after.id,
      before,
      after: { ...after, reason },
    });
    return c.json(toSubscriptionJson(r.after), 200);
  },
);

const InvoiceAction = TenantParams.extend({
  invoiceId: z.uuid().openapi({ param: { name: "invoiceId", in: "path" } }),
});

admin.openapi(
  createRoute({
    method: "post",
    path: "/admin/tenants/{tenantId}/invoices/{invoiceId}/mark-paid",
    tags: ["Platform admin"],
    summary: "Record a bank transfer (or other offline payment) against an open invoice",
    request: {
      params: InvoiceAction,
      ...json(
        z.object({
          method: z.enum(["bank", "other"]).default("bank"),
          reference: z.string().trim().min(3).max(120),
          reason: Reason,
        }),
      ),
    },
    responses: { 200: ok(BillingInvoiceSchema), ...errorResponses },
  }),
  async (c) => {
    const { tenantId, invoiceId } = c.req.valid("param");
    const body = c.req.valid("json");
    const adminId = c.get("user")!.id;
    const r = await runBilling(() =>
      c.var.tx((tx) =>
        markInvoicePaidManually(tx, {
          tenantId,
          invoiceId,
          method: body.method,
          reference: body.reference,
          actorUserId: adminId,
        }),
      ),
    );
    await asAdmin(c, (tx) =>
      tx.insert(schema.platformAuditLogs).values({
        actorUserId: adminId,
        action: "invoice.marked_paid",
        tenantId,
        reason: body.reason,
        details: {
          invoice: r.invoice.number,
          reference: body.reference,
          amountPaisa: r.invoice.totalPaisa,
        },
        ...requestMeta(c),
      }),
    );
    c.set("audit", {
      action: "platform.invoice_paid",
      entity: "billing_invoice",
      entityId: invoiceId,
      after: { reference: body.reference, reason: body.reason },
    });
    return c.json(toInvoiceJson(r.invoice), 200);
  },
);

admin.openapi(
  createRoute({
    method: "post",
    path: "/admin/tenants/{tenantId}/invoices/{invoiceId}/void",
    tags: ["Platform admin"],
    summary: "Void an open invoice (it stays on record)",
    request: { params: InvoiceAction, ...json(z.object({ reason: Reason })) },
    responses: { 200: ok(BillingInvoiceSchema), ...errorResponses },
  }),
  async (c) => {
    const { tenantId, invoiceId } = c.req.valid("param");
    const { reason } = c.req.valid("json");
    const inv = await runBilling(() => c.var.tx((tx) => voidInvoice(tx, invoiceId, reason)));
    await asAdmin(c, (tx) =>
      tx.insert(schema.platformAuditLogs).values({
        actorUserId: c.get("user")!.id,
        action: "invoice.voided",
        tenantId,
        reason,
        details: { invoice: inv.number, amountPaisa: inv.totalPaisa },
        ...requestMeta(c),
      }),
    );
    c.set("audit", {
      action: "platform.invoice_voided",
      entity: "billing_invoice",
      entityId: invoiceId,
      after: { reason },
    });
    return c.json(toInvoiceJson(inv), 200);
  },
);

admin.openapi(
  createRoute({
    method: "post",
    path: "/admin/tenants/{tenantId}/impersonate",
    tags: ["Platform admin"],
    summary: `View the business as its owner sees it, read-only, for ${IMPERSONATION_MINUTES} minutes. Reason required; logged for Resovia and for the business.`,
    request: { params: TenantParams, ...json(z.object({ reason: Reason })) },
    responses: {
      200: ok(z.object({ sessionId: z.uuid(), tenantId: z.uuid(), expiresAt: z.string() })),
      ...errorResponses,
    },
  }),
  async (c) => {
    const { tenantId } = c.req.valid("param");
    const { reason } = c.req.valid("json");
    const meta = requestMeta(c);
    const adminId = c.get("user")!.id;
    const session = await runBilling(() =>
      asAdmin(c, async (tx) => {
        const s = await startImpersonation(tx, {
          adminUserId: adminId,
          tenantId,
          reason,
          ip: meta.ip,
        });
        await tx.insert(schema.platformAuditLogs).values({
          actorUserId: adminId,
          action: "impersonation.started",
          tenantId,
          reason,
          details: { sessionId: s.id, expiresAt: s.expiresAt },
          ...meta,
        });
        return s;
      }),
    );
    setCookie(c, IMPERSONATION_COOKIE, session.id, {
      path: "/",
      httpOnly: true,
      sameSite: "Lax",
      secure: c.req.url.startsWith("https://"),
      maxAge: IMPERSONATION_MINUTES * 60,
    });
    c.set("audit", {
      action: "impersonation.started",
      entity: "tenant",
      entityId: tenantId,
      after: { reason, expiresAt: session.expiresAt.toISOString(), byResovia: true },
    });
    return c.json(
      { sessionId: session.id, tenantId, expiresAt: session.expiresAt.toISOString() },
      200,
    );
  },
);

admin.openapi(
  createRoute({
    method: "post",
    path: "/admin/impersonation/end",
    tags: ["Platform admin"],
    summary: "End the current support view (safe to repeat)",
    responses: {
      200: ok(z.object({ ended: z.boolean(), tenantId: z.uuid().nullable() })),
      ...errorResponses,
    },
  }),
  async (c) => {
    const id = getCookie(c, IMPERSONATION_COOKIE);
    deleteCookie(c, IMPERSONATION_COOKIE, { path: "/" });
    if (!id || !UUID.test(id)) return c.json({ ended: false, tenantId: null }, 200);
    const adminId = c.get("user")!.id;
    const meta = requestMeta(c);
    const ended = await asAdmin(c, async (tx) => {
      const s = await endImpersonation(tx, id, adminId);
      if (s) {
        await tx.insert(schema.platformAuditLogs).values({
          actorUserId: adminId,
          action: "impersonation.ended",
          tenantId: s.tenantId,
          details: { sessionId: s.id },
          ...meta,
        });
      }
      return s;
    });
    if (ended) {
      await withTenant({ tenantId: ended.tenantId, userId: adminId }, (tx) =>
        tx.insert(schema.auditLogs).values({
          tenantId: ended.tenantId,
          actorUserId: adminId,
          action: "impersonation.ended",
          entity: "tenant",
          entityId: ended.tenantId,
          ...meta,
        }),
      );
    }
    return c.json({ ended: Boolean(ended), tenantId: ended?.tenantId ?? null }, 200);
  },
);

admin.openapi(
  createRoute({
    method: "get",
    path: "/admin/plans",
    tags: ["Platform admin"],
    summary: "Every plan with its prices (including hidden ones)",
    responses: { 200: ok(z.array(PlanPriceSchema)), ...errorResponses },
  }),
  async (c) => {
    const plans = await getDb().transaction((tx) => listPlans(tx));
    return c.json(plans.map(toPlanJson), 200);
  },
);

const PlanPriceBody = z
  .object({
    pricePerUnitMonthPaisa: z.number().int().min(0),
    launchPricePerUnitMonthPaisa: z.number().int().min(0).nullable(),
    launchEndsOn: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable(),
    activationFeePaisa: z.number().int().min(0),
    launchActivationFeePaisa: z.number().int().min(0).nullable(),
    bookingCommissionBps: z.number().int().min(0).max(10_000),
    minUnits: z.number().int().min(1),
    maxUnits: z.number().int().min(1).nullable(),
    discount6mBps: z.number().int().min(0).max(10_000),
    discount12mBps: z.number().int().min(0).max(10_000),
    isPublic: z.boolean(),
    reason: Reason,
  })
  .refine((v) => v.maxUnits === null || v.maxUnits >= v.minUnits, {
    message: "The maximum must be at least the minimum.",
    path: ["maxUnits"],
  })
  .openapi("PlanPriceUpdate");

admin.openapi(
  createRoute({
    method: "put",
    path: "/admin/plans/{code}",
    tags: ["Platform admin"],
    summary:
      "Set a plan's prices. New prices apply to new choices and renewals; locked-in prices stay.",
    request: {
      params: z.object({ code: PlanCodeSchema.openapi({ param: { name: "code", in: "path" } }) }),
      ...json(PlanPriceBody),
    },
    responses: { 200: ok(PlanPriceSchema), ...errorResponses },
  }),
  async (c) => {
    const { code } = c.req.valid("param");
    const { reason, ...prices } = c.req.valid("json");
    const before = (await getDb().transaction((tx) => listPlans(tx))).find((p) => p.code === code);
    await asAdmin(c, async (tx) => {
      await updatePlanPrices(tx, code, prices);
      await tx.insert(schema.platformAuditLogs).values({
        actorUserId: c.get("user")!.id,
        action: "plan.prices_changed",
        reason,
        details: { code, before: before ? toPlanJson(before) : null, after: prices },
        ...requestMeta(c),
      });
    });
    const after = (await getDb().transaction((tx) => listPlans(tx))).find((p) => p.code === code)!;
    return c.json(toPlanJson(after), 200);
  },
);

admin.openapi(
  createRoute({
    method: "get",
    path: "/admin/audit",
    tags: ["Platform admin"],
    summary:
      "Platform audit log: plan changes, price edits, payments recorded by staff, impersonation",
    request: { query: z.object({ tenantId: z.uuid().optional() }) },
    responses: { 200: ok(z.array(AuditSchema)), ...errorResponses },
  }),
  async (c) => {
    const { tenantId } = c.req.valid("query");
    const rows = await asAdmin(c, (tx) => listPlatformAudit(tx, { tenantId, limit: 200 }));
    const names = await actorNames(rows.map((r) => r.actorUserId));
    const tenants = new Map((await loadTenants(c)).map((t) => [t.id, t.name]));
    return c.json(
      rows.map((r) => toAuditJson(r, names, r.tenantId ? (tenants.get(r.tenantId) ?? null) : null)),
      200,
    );
  },
);

/* ---------- daily billing run (cron or admin) ---------- */

const digest = (v: string) => createHash("sha256").update(v).digest();
const safeEqual = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

export const billingCron = new OpenAPIHono<AppEnv>();
billingCron.post("/cron/billing", async (c) => {
  const secret = process.env.BILLING_CRON_SECRET;
  const user = c.get("user");
  const given = c.req.header("x-cron-secret");
  const byCron = Boolean(secret && given) && safeEqual(given!, secret!);
  if (!byCron && !user?.isPlatformAdmin) throw new ApiError(404, "not_found", "No such endpoint.");
  const now = new Date();
  const due = await tenantsDueForRenewal(getDb(), new Date(now.getTime() + 7 * 86_400_000));
  let issued = 0;
  for (const tenantId of due) {
    const inv = await withTenant({ tenantId }, (tx) =>
      ensureRenewalInvoice(tx, { tenantId, userId: null }, now),
    );
    if (inv && inv.issuedAt.getTime() >= now.getTime() - 5_000) issued += 1;
  }
  return c.json({ checked: due.length, issued }, 200);
});
