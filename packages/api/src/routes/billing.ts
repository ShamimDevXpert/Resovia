import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { GRACE_DAYS, BillingRuleError, TERM_MONTHS, isoDay } from "@resovia/core/billing";
import {
  BillingError,
  billingOverview,
  billingPaymentTenant,
  cancelPendingChange,
  changePlan,
  getBillingInvoice,
  getDb,
  listInvoicePayments,
  listPlans,
  previewChange,
  recordBillingPaymentOutcome,
  schema,
  startBillingPayment,
  withTenant,
  type InvoiceRow,
  type PaymentRow,
  type PlanWithPrice,
  type SubscriptionRow,
} from "@resovia/db";
import { ApiError } from "../lib/errors";
import {
  GatewayUnavailable,
  appBaseUrl,
  gatewayMode,
  getBillingGateway,
} from "../lib/billing-gateway";
import { moduleGuard } from "../lib/module-guard";
import type { AppEnv } from "../types";
import { PlanCodeSchema, errorResponses } from "./schemas";

/* ---------- errors ---------- */

const STATUS: Record<string, 404 | 409 | 422 | 503> = {
  not_found: 404,
  no_subscription: 404,
  quote_only: 422,
  units_below_usage: 422,
  no_change: 409,
  invoice_not_open: 409,
  amount_out_of_range: 422,
  amount_mismatch: 409,
  invalid_request: 422,
  bad_units: 422,
  too_many_units: 422,
};

export function billingApiError(err: unknown): ApiError | null {
  if (err instanceof BillingError || err instanceof BillingRuleError) {
    return new ApiError(STATUS[err.code] ?? 422, err.code, err.message, err.details);
  }
  if (err instanceof GatewayUnavailable) {
    return new ApiError(503, "gateway_unavailable", err.message);
  }
  return null;
}
export const runBilling = async <T>(fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn();
  } catch (err) {
    throw billingApiError(err) ?? err;
  }
};

/* ---------- schemas ---------- */

const Paisa = z.number().int().openapi({ description: "Integer paisa (100 = ৳1)" });
const Term = z.union(
  TERM_MONTHS.map((n) => z.literal(n)) as [z.ZodLiteral<1>, z.ZodLiteral<6>, z.ZodLiteral<12>],
);
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

export const PlanPriceSchema = z
  .object({
    code: PlanCodeSchema,
    name: z.string(),
    unit: z.enum(["room", "outlet"]),
    pricePerUnitMonthPaisa: Paisa.nullable(),
    launchPricePerUnitMonthPaisa: Paisa.nullable(),
    launchEndsOn: z.string().nullable(),
    activationFeePaisa: Paisa,
    launchActivationFeePaisa: Paisa.nullable(),
    bookingCommissionBps: z.number().int(),
    minUnits: z.number().int(),
    maxUnits: z.number().int().nullable(),
    discount6mBps: z.number().int(),
    discount12mBps: z.number().int(),
    isPublic: z.boolean(),
    modules: z.array(z.string()),
  })
  .openapi("PlanPrice");
export const toPlanJson = (p: PlanWithPrice): z.infer<typeof PlanPriceSchema> => ({
  code: p.code,
  name: p.name,
  unit: p.unit,
  pricePerUnitMonthPaisa: p.pricePerUnitMonthPaisa,
  launchPricePerUnitMonthPaisa: p.launchPricePerUnitMonthPaisa,
  launchEndsOn: p.launchEndsOn,
  activationFeePaisa: p.activationFeePaisa,
  launchActivationFeePaisa: p.launchActivationFeePaisa,
  bookingCommissionBps: p.bookingCommissionBps,
  minUnits: p.minUnits,
  maxUnits: p.maxUnits,
  discount6mBps: p.discount6mBps,
  discount12mBps: p.discount12mBps,
  isPublic: p.isPublic,
  modules: p.modules,
});

const LineSchema = z.object({ code: z.string(), label: z.string(), amountPaisa: Paisa });
export const BillingInvoiceSchema = z
  .object({
    id: z.uuid(),
    number: z.string(),
    kind: z.enum(["subscription", "renewal", "proration", "manual"]),
    status: z.enum(["open", "paid", "void"]),
    planCode: PlanCodeSchema,
    termMonths: z.number().int(),
    units: z.number().int(),
    unitPricePaisa: Paisa,
    periodStart: z.string().nullable(),
    periodEnd: z.string().nullable(),
    lines: z.array(LineSchema),
    subtotalPaisa: Paisa,
    vatBps: z.number().int(),
    vatPaisa: Paisa,
    totalPaisa: Paisa,
    includesActivation: z.boolean(),
    dueAt: z.string(),
    issuedAt: z.string(),
    paidAt: z.string().nullable(),
    voidedAt: z.string().nullable(),
    voidReason: z.string().nullable(),
  })
  .openapi("BillingInvoice");
export const toInvoiceJson = (i: InvoiceRow): z.infer<typeof BillingInvoiceSchema> => ({
  id: i.id,
  number: i.number,
  kind: i.kind,
  status: i.status,
  planCode: i.planCode,
  termMonths: i.termMonths,
  units: i.units,
  unitPricePaisa: i.unitPricePaisa,
  periodStart: iso(i.periodStart),
  periodEnd: iso(i.periodEnd),
  lines: i.lines,
  subtotalPaisa: i.subtotalPaisa,
  vatBps: i.vatBps,
  vatPaisa: i.vatPaisa,
  totalPaisa: i.totalPaisa,
  includesActivation: i.includesActivation,
  dueAt: i.dueAt.toISOString(),
  issuedAt: i.issuedAt.toISOString(),
  paidAt: iso(i.paidAt),
  voidedAt: iso(i.voidedAt),
  voidReason: i.voidReason,
});

export const BillingSubscriptionSchema = z
  .object({
    planCode: PlanCodeSchema,
    status: z.enum(["trial", "active", "past_due", "cancelled"]),
    termMonths: z.number().int(),
    billedUnits: z.number().int(),
    unitPricePaisa: Paisa.nullable(),
    recurringPaisa: Paisa,
    trialEndsAt: z.string().nullable(),
    currentPeriodStart: z.string().nullable(),
    currentPeriodEnd: z.string().nullable(),
    activationPaid: z.boolean(),
    pendingPlanCode: PlanCodeSchema.nullable(),
    pendingUnits: z.number().int().nullable(),
    pendingTermMonths: z.number().int().nullable(),
    customFeatures: z.array(z.string()),
  })
  .openapi("BillingSubscription");
export const toSubscriptionJson = (
  s: SubscriptionRow,
): z.infer<typeof BillingSubscriptionSchema> => ({
  planCode: s.planCode,
  status: s.status,
  termMonths: s.termMonths,
  billedUnits: s.billedUnits,
  unitPricePaisa: s.unitPricePaisa,
  recurringPaisa: s.recurringPaisa,
  trialEndsAt: iso(s.trialEndsAt),
  currentPeriodStart: iso(s.currentPeriodStart),
  currentPeriodEnd: iso(s.currentPeriodEnd),
  activationPaid: s.activationPaidAt !== null,
  pendingPlanCode: s.pendingPlanCode,
  pendingUnits: s.pendingUnits,
  pendingTermMonths: s.pendingTermMonths,
  customFeatures: s.customFeatures,
});

export const BillingStatusSchema = z
  .object({
    state: z.enum(["trial", "active", "grace", "read_only", "cancelled"]),
    readOnly: z.boolean(),
    dueSince: z.string().nullable(),
    graceEndsAt: z.string().nullable(),
    graceDays: z.number().int(),
  })
  .openapi("BillingStatus");

const PaymentSchema = z.object({
  id: z.uuid(),
  tranId: z.string(),
  gateway: z.string(),
  method: z.string(),
  status: z.enum(["initiated", "succeeded", "failed", "cancelled"]),
  amountPaisa: Paisa,
  cardType: z.string().nullable(),
  gatewayRef: z.string().nullable(),
  createdAt: z.string(),
});
const toPaymentJson = (p: PaymentRow): z.infer<typeof PaymentSchema> => ({
  id: p.id,
  tranId: p.tranId,
  gateway: p.gateway,
  method: p.method,
  status: p.status,
  amountPaisa: p.amountPaisa,
  cardType: p.cardType,
  gatewayRef: p.gatewayRef,
  createdAt: p.createdAt.toISOString(),
});

const QuoteSchema = z.object({
  planCode: PlanCodeSchema,
  unit: z.enum(["room", "outlet"]),
  units: z.number().int(),
  billedUnits: z.number().int(),
  termMonths: z.number().int(),
  unitPricePaisa: Paisa,
  listUnitPricePaisa: Paisa,
  monthlyPaisa: Paisa,
  discountBps: z.number().int(),
  termGrossPaisa: Paisa,
  termDiscountPaisa: Paisa,
  subscriptionPaisa: Paisa,
  activationPaisa: Paisa,
  listActivationPaisa: Paisa,
  firstBillPaisa: Paisa,
  renewalPaisa: Paisa,
  effectiveMonthlyPaisa: Paisa,
  bookingCommissionBps: z.number().int(),
});
const PreviewSchema = z
  .object({
    kind: z.enum(["first", "upgrade", "downgrade", "same"]),
    effective: z.enum(["now", "renewal"]),
    quote: QuoteSchema,
    proration: z
      .object({
        totalDays: z.number().int(),
        remainingDays: z.number().int(),
        creditPaisa: Paisa,
        chargePaisa: Paisa,
        netPaisa: Paisa,
      })
      .nullable(),
    dueNowPaisa: Paisa,
    unitsInUse: z.number().int(),
    termChangeAtRenewal: z.boolean(),
  })
  .openapi("PlanChangePreview");

const ChangeBody = z
  .object({
    planCode: PlanCodeSchema,
    units: z.number().int().min(1).max(100_000),
    termMonths: Term,
  })
  .openapi("PlanChange");

const ok = <T extends z.ZodType>(schema: T, description = "OK") => ({
  content: { "application/json": { schema } },
  description,
});
const json = <T extends z.ZodType>(schema: T) => ({
  body: { content: { "application/json": { schema } }, required: true },
});
const InvoiceParams = z.object({
  invoiceId: z.uuid().openapi({ param: { name: "invoiceId", in: "path" } }),
});

/* ---------- routes ---------- */

export const billing = new OpenAPIHono<AppEnv>();

// Public: the pricing page reads the same plans table the invoices use.
billing.openapi(
  createRoute({
    method: "get",
    path: "/pricing/plans",
    tags: ["Billing"],
    summary: "Public plan prices (per room or per outlet, monthly), discounts and limits",
    responses: {
      200: ok(
        z.object({
          plans: z.array(PlanPriceSchema),
          today: z.string(),
          graceDays: z.number().int(),
          termMonths: z.array(z.number().int()),
        }),
      ),
    },
  }),
  async (c) => {
    // Plans are a global catalogue; any tenant id works for the read.
    const plans = await getDb().transaction((tx) => listPlans(tx));
    c.header("cache-control", "public, max-age=300");
    return c.json(
      {
        plans: plans.filter((p) => p.isPublic).map(toPlanJson),
        today: isoDay(new Date()),
        graceDays: GRACE_DAYS,
        termMonths: [...TERM_MONTHS],
      },
      200,
    );
  },
);

const guard = moduleGuard({ read: "billing:read", write: "billing:manage", feature: "billing" });
billing.use("/billing", ...guard);
billing.use("/billing/*", ...guard);

const actorOf = (c: { var: AppEnv["Variables"] }) => ({
  tenantId: c.var.tenant.tenantId,
  userId: c.var.tenant.userId,
});

const OverviewSchema = z
  .object({
    subscription: BillingSubscriptionSchema,
    plan: PlanPriceSchema,
    plans: z.array(PlanPriceSchema),
    status: BillingStatusSchema,
    openInvoices: z.array(BillingInvoiceSchema),
    invoices: z.array(BillingInvoiceSchema),
    unitsInUse: z.number().int(),
    currentUnitPricePaisa: Paisa.nullable(),
    today: z.string(),
    gateway: z.enum(["live", "sandbox", "mock", "unconfigured"]),
  })
  .openapi("BillingOverview");

billing.openapi(
  createRoute({
    method: "get",
    path: "/billing",
    tags: ["Billing"],
    summary: "Plan, billing status (trial, grace, read-only), open and past invoices",
    responses: { 200: ok(OverviewSchema), ...errorResponses },
  }),
  async (c) => {
    const result = await runBilling(() =>
      c.var.tx(async (tx) => ({
        overview: await billingOverview(tx, actorOf(c)),
        plans: await listPlans(tx),
      })),
    );
    const { overview: o, plans } = result;
    return c.json(
      {
        subscription: toSubscriptionJson(o.subscription),
        plan: toPlanJson(o.plan),
        plans: plans.filter((p) => p.isPublic || p.code === o.plan.code).map(toPlanJson),
        status: {
          state: o.status.state,
          readOnly: o.status.readOnly,
          dueSince: iso(o.status.dueSince),
          graceEndsAt: iso(o.status.graceEndsAt),
          graceDays: GRACE_DAYS,
        },
        openInvoices: o.openInvoices.map(toInvoiceJson),
        invoices: o.invoices.map(toInvoiceJson),
        unitsInUse: o.unitsInUse,
        currentUnitPricePaisa: o.currentUnitPricePaisa,
        today: o.today,
        gateway: gatewayMode(),
      },
      200,
    );
  },
);

billing.openapi(
  createRoute({
    method: "get",
    path: "/billing/invoices/{invoiceId}",
    tags: ["Billing"],
    summary: "One invoice with its payment events",
    request: { params: InvoiceParams },
    responses: {
      200: ok(z.object({ invoice: BillingInvoiceSchema, payments: z.array(PaymentSchema) })),
      ...errorResponses,
    },
  }),
  async (c) => {
    const { invoiceId } = c.req.valid("param");
    const r = await runBilling(() =>
      c.var.tx(async (tx) => ({
        invoice: await getBillingInvoice(tx, invoiceId),
        payments: await listInvoicePayments(tx, invoiceId),
      })),
    );
    return c.json(
      { invoice: toInvoiceJson(r.invoice), payments: r.payments.map(toPaymentJson) },
      200,
    );
  },
);

billing.openapi(
  createRoute({
    method: "get",
    path: "/billing/change-preview",
    tags: ["Billing"],
    summary: "What a plan, rooms or term change costs now and later (nothing is saved)",
    request: {
      query: z.object({
        planCode: PlanCodeSchema,
        units: z.coerce.number().int().min(1).max(100_000),
        termMonths: z.coerce.number().int(),
      }),
    },
    responses: { 200: ok(PreviewSchema), ...errorResponses },
  }),
  async (c) => {
    const q = c.req.valid("query");
    const preview = await runBilling(() => c.var.tx((tx) => previewChange(tx, q)));
    return c.json(preview, 200);
  },
);

billing.openapi(
  createRoute({
    method: "post",
    path: "/billing/change",
    tags: ["Billing"],
    summary:
      "Change plan, rooms or term. On trial: switch now and issue the first invoice. Upgrade: now, prorated. Downgrade or new term: at renewal.",
    request: json(ChangeBody),
    responses: {
      200: ok(
        z.object({
          preview: PreviewSchema,
          subscription: BillingSubscriptionSchema,
          invoice: BillingInvoiceSchema.nullable(),
        }),
      ),
      ...errorResponses,
    },
  }),
  async (c) => {
    const body = c.req.valid("json");
    const r = await runBilling(() => c.var.tx((tx) => changePlan(tx, body, actorOf(c))));
    c.set("audit", {
      action: `billing.${r.preview.kind === "first" ? "plan_chosen" : r.preview.kind}`,
      entity: "subscription",
      entityId: r.subscription.id,
      after: { ...body, invoice: r.invoice?.number ?? null, effective: r.preview.effective },
    });
    return c.json(
      {
        preview: r.preview,
        subscription: toSubscriptionJson(r.subscription),
        invoice: r.invoice ? toInvoiceJson(r.invoice) : null,
      },
      200,
    );
  },
);

billing.openapi(
  createRoute({
    method: "post",
    path: "/billing/pending-change/cancel",
    tags: ["Billing"],
    summary: "Keep the current plan: cancel a change scheduled for the renewal",
    responses: { 200: ok(BillingSubscriptionSchema), ...errorResponses },
  }),
  async (c) => {
    const sub = await runBilling(() => c.var.tx((tx) => cancelPendingChange(tx, actorOf(c))));
    c.set("audit", {
      action: "billing.pending_cancelled",
      entity: "subscription",
      entityId: sub.id,
    });
    return c.json(toSubscriptionJson(sub), 200);
  },
);

billing.openapi(
  createRoute({
    method: "post",
    path: "/billing/invoices/{invoiceId}/pay",
    tags: ["Billing"],
    summary:
      "Start an online payment (SSLCommerz: bKash, Nagad, card). Returns the page to send the browser to.",
    request: {
      params: InvoiceParams,
      ...json(z.object({ method: z.enum(["any", "bkash", "nagad", "card"]).default("any") })),
    },
    responses: {
      200: ok(z.object({ redirectUrl: z.string(), tranId: z.string(), gateway: z.string() })),
      ...errorResponses,
      503: ok(
        z.object({ error: z.object({ code: z.string(), message: z.string() }) }),
        "Gateway unavailable",
      ),
    },
  }),
  async (c) => {
    const { invoiceId } = c.req.valid("param");
    const { method } = c.req.valid("json");
    const gateway = await runBilling(async () => getBillingGateway());
    const user = c.var.user!;
    const started = await runBilling(() =>
      c.var.tx((tx) =>
        startBillingPayment(tx, {
          tenantId: c.var.tenant.tenantId,
          invoiceId,
          gateway: gateway.name,
          method,
          actorUserId: user.id,
        }),
      ),
    );
    const base = `${appBaseUrl()}/api/v1/billing-gateway/sslcommerz`;
    const { redirectUrl } = await runBilling(() =>
      gateway.init({
        tranId: started.payment.tranId,
        amountPaisa: started.payment.amountPaisa,
        invoiceNumber: started.invoice.number,
        method,
        customer: { name: user.name, email: user.email, phone: user.phoneNumber ?? null },
        urls: {
          success: `${base}/return/success`,
          fail: `${base}/return/fail`,
          cancel: `${base}/return/cancel`,
          ipn: `${base}/ipn`,
        },
      }),
    );
    c.set("audit", {
      action: "billing.payment_started",
      entity: "billing_invoice",
      entityId: invoiceId,
      after: { tranId: started.payment.tranId, method, gateway: gateway.name },
    });
    return c.json({ redirectUrl, tranId: started.payment.tranId, gateway: gateway.mode }, 200);
  },
);

// Development gateway: the mock payment page reports the outcome here.
billing.openapi(
  createRoute({
    method: "post",
    path: "/billing/mock/complete",
    tags: ["Billing"],
    summary: "Mock gateway only: finish a test payment as paid, failed or cancelled",
    request: json(
      z.object({
        tranId: z.string().min(4).max(40),
        outcome: z.enum(["succeeded", "failed", "cancelled"]),
      }),
    ),
    responses: {
      200: ok(z.object({ invoice: BillingInvoiceSchema, applied: z.boolean() })),
      ...errorResponses,
    },
  }),
  async (c) => {
    if (gatewayMode() !== "mock") throw new ApiError(404, "not_found", "No such endpoint.");
    const { tranId, outcome } = c.req.valid("json");
    const r = await runBilling(() =>
      c.var.tx((tx) =>
        recordBillingPaymentOutcome(tx, {
          tranId,
          status: outcome,
          gatewayRef: `MOCK-${tranId}`,
          cardType: "MOCK",
          actorUserId: c.var.tenant.userId,
        }),
      ),
    );
    c.set("audit", {
      action: `billing.payment_${outcome}`,
      entity: "billing_invoice",
      entityId: r.invoice.id,
      after: { tranId, gateway: "mock" },
    });
    return c.json({ invoice: toInvoiceJson(r.invoice), applied: r.applied }, 200);
  },
);

/* ---------- SSLCommerz callbacks (no session: the tran_id finds the tenant) ---------- */

export const billingGateway = new OpenAPIHono<AppEnv>();

async function settleFromGateway(
  form: Record<string, string>,
  requestId: string,
  hint: "success" | "fail" | "cancel" | "ipn",
) {
  const tranId = form.tran_id ?? "";
  if (!/^[A-Za-z0-9]{6,40}$/.test(tranId)) return { ok: false as const, reason: "bad_tran" };
  const tenantId = await billingPaymentTenant(getDb(), tranId);
  if (!tenantId) return { ok: false as const, reason: "unknown_tran" };

  let status: "succeeded" | "failed" | "cancelled";
  let validation: Awaited<ReturnType<ReturnType<typeof getBillingGateway>["validate"]>> | null =
    null;
  const gatewayStatus = (form.status ?? "").toUpperCase();
  if (hint === "cancel" || gatewayStatus === "CANCELLED") status = "cancelled";
  else if (hint === "fail" || gatewayStatus === "FAILED") status = "failed";
  else if (form.val_id) {
    // Never trust the posted status: ask SSLCommerz with the val_id.
    validation = await getBillingGateway().validate(form.val_id);
    if (!validation.valid || validation.tranId !== tranId)
      return { ok: false as const, reason: "invalid" };
    if (validation.currency && validation.currency !== "BDT")
      return { ok: false as const, reason: "currency" };
    status = "succeeded";
  } else return { ok: false as const, reason: "no_val_id" };

  const result = await withTenant({ tenantId }, async (tx) => {
    const r = await recordBillingPaymentOutcome(tx, {
      tranId,
      status,
      amountPaisa: validation?.amountPaisa ?? undefined,
      gatewayRef: validation?.bankTranId ?? form.bank_tran_id ?? form.val_id ?? null,
      cardType: validation?.cardType ?? form.card_type ?? null,
      raw: validation?.raw ?? form,
    });
    if (!r.replay) {
      await tx.insert(schema.auditLogs).values({
        tenantId,
        actorUserId: null,
        action: `billing.payment_${status}`,
        entity: "billing_invoice",
        entityId: r.invoice.id,
        after: { tranId, via: hint, needsAttention: r.needsAttention },
        requestId,
      });
    }
    return r;
  });
  return { ok: true as const, status, result };
}

const formOf = async (req: { parseBody: () => Promise<Record<string, unknown>> }) => {
  const body = await req.parseBody().catch(() => ({}));
  return Object.fromEntries(
    Object.entries(body).filter((e): e is [string, string] => typeof e[1] === "string"),
  );
};

billingGateway.post("/billing-gateway/sslcommerz/ipn", async (c) => {
  const form = await formOf(c.req);
  const r = await runBilling(() => settleFromGateway(form, c.get("requestId"), "ipn"));
  // SSLCommerz only needs a 200; the reason helps when reading its IPN log.
  return c.json({ ok: r.ok, ...(r.ok ? { status: r.status } : { reason: r.reason }) }, 200);
});

billingGateway.post("/billing-gateway/sslcommerz/return/:result", async (c) => {
  const result = c.req.param("result");
  const hint = result === "success" ? "success" : result === "cancel" ? "cancel" : "fail";
  const form = await formOf(c.req);
  let outcome = hint === "success" ? "failed" : hint === "cancel" ? "cancelled" : "failed";
  try {
    const r = await settleFromGateway(form, c.get("requestId"), hint);
    if (r.ok) outcome = r.status;
  } catch (err) {
    console.error("[billing] gateway return", err);
  }
  // Relative: the browser comes back to the origin it paid from.
  return c.redirect(`/billing/plan?payment=${outcome}`, 303);
});
