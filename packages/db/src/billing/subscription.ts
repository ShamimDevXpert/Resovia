import type { PlanCode } from "@resovia/core";
import {
  GATEWAY_MIN_PAISA,
  PLATFORM_VAT_BPS,
  RENEWAL_NOTICE_DAYS,
  addDaysUtc,
  billingStatus,
  classifyChange,
  isTermMonths,
  isoDay,
  prorate,
  quote,
  termEnd,
  unitPrice,
  type BillingStatus,
  type PlanPrice,
  type Quote,
  type TermMonths,
} from "@resovia/core/billing";
import { applyBps, formatTaka } from "@resovia/core/money";
import { and, desc, eq, sql } from "drizzle-orm";
import type { Tx } from "../client";
import {
  billingInvoices,
  outlets,
  rooms,
  subscriptions,
  type BillingInvoiceLine,
} from "../schema/index";
import { BillingError } from "./errors";
import { getPlan } from "./plans";

export type SubscriptionRow = typeof subscriptions.$inferSelect;
export type InvoiceRow = typeof billingInvoices.$inferSelect;

/* ------------------------------------------------------------------ reads */

export async function getSubscription(tx: Tx, opts: { lock?: boolean } = {}) {
  const q = tx.select().from(subscriptions).limit(1);
  const [row] = opts.lock ? await q.for("update") : await q;
  if (!row) throw new BillingError("no_subscription", "This business has no subscription.");
  return row;
}

export async function oldestOpenDueAt(tx: Tx): Promise<Date | null> {
  const [row] = await tx
    .select({ due: sql<Date | null>`min(${billingInvoices.dueAt})` })
    .from(billingInvoices)
    .where(eq(billingInvoices.status, "open"));
  return row?.due ? new Date(row.due) : null;
}

export const statusOf = (sub: SubscriptionRow, oldestDue: Date | null, now: Date): BillingStatus =>
  billingStatus({
    status: sub.status,
    trialEndsAt: sub.trialEndsAt,
    currentPeriodEnd: sub.currentPeriodEnd,
    oldestOpenDueAt: oldestDue,
    now,
  });

/** Billing status for the current tenant (used on every request). */
export async function loadBillingStatus(
  tx: Tx,
  now = new Date(),
): Promise<{ sub: SubscriptionRow | null; status: BillingStatus | null }> {
  const [sub] = await tx.select().from(subscriptions).limit(1);
  if (!sub) return { sub: null, status: null };
  return { sub, status: statusOf(sub, await oldestOpenDueAt(tx), now) };
}

/** Rooms (or outlets, for a per-outlet plan) the business actually runs. */
export async function unitsInUse(tx: Tx, unit: PlanPrice["unit"]): Promise<number> {
  const table = unit === "outlet" ? outlets : rooms;
  const [row] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(table)
    .where(eq(table.isActive, true));
  return row?.n ?? 0;
}

export async function listBillingInvoices(tx: Tx, opts: { limit?: number } = {}) {
  return tx
    .select()
    .from(billingInvoices)
    .orderBy(desc(billingInvoices.issuedAt), desc(billingInvoices.number))
    .limit(opts.limit ?? 100);
}

export async function getBillingInvoice(tx: Tx, id: string, opts: { lock?: boolean } = {}) {
  const q = tx.select().from(billingInvoices).where(eq(billingInvoices.id, id));
  const [row] = opts.lock ? await q.for("update") : await q;
  if (!row) throw new BillingError("not_found", "Invoice not found.");
  return row;
}

/* ------------------------------------------------------------------ invoices */

const unitWord = (plan: PlanPrice, n: number) =>
  plan.unit === "outlet" ? (n === 1 ? "outlet" : "outlets") : n === 1 ? "room" : "rooms";

function subscriptionLines(plan: PlanPrice & { name: string }, q: Quote): BillingInvoiceLine[] {
  const lines: BillingInvoiceLine[] = [
    {
      code: "subscription",
      label: `${plan.name}: ${q.billedUnits} ${unitWord(plan, q.billedUnits)} × ${formatTaka(q.unitPricePaisa)} × ${q.termMonths} ${q.termMonths === 1 ? "month" : "months"}`,
      amountPaisa: q.termGrossPaisa,
    },
  ];
  if (q.termDiscountPaisa > 0) {
    lines.push({
      code: "term_discount",
      label: `${q.termMonths}-month discount (${q.discountBps / 100}%)`,
      amountPaisa: -q.termDiscountPaisa,
    });
  }
  if (q.activationPaisa > 0) {
    lines.push({
      code: "activation",
      label: "Activation (one time)",
      amountPaisa: q.activationPaisa,
    });
  }
  return lines;
}

async function issueInvoice(
  tx: Tx,
  input: {
    tenantId: string;
    kind: InvoiceRow["kind"];
    planCode: PlanCode;
    termMonths: TermMonths;
    units: number;
    unitPricePaisa: number;
    lines: BillingInvoiceLine[];
    dueAt: Date;
    periodStart?: Date | null;
    periodEnd?: Date | null;
    includesActivation?: boolean;
    createdBy: string | null;
  },
): Promise<InvoiceRow> {
  const subtotal = input.lines.reduce((s, l) => s + l.amountPaisa, 0);
  if (subtotal < 0) throw new BillingError("invalid_request", "An invoice cannot be negative.");
  const vat = applyBps(subtotal, PLATFORM_VAT_BPS);
  const [row] = await tx
    .insert(billingInvoices)
    .values({
      tenantId: input.tenantId,
      number: sql`DEFAULT`,
      kind: input.kind,
      planCode: input.planCode,
      termMonths: input.termMonths,
      units: input.units,
      unitPricePaisa: input.unitPricePaisa,
      lines: input.lines,
      subtotalPaisa: subtotal,
      vatBps: PLATFORM_VAT_BPS,
      vatPaisa: vat,
      totalPaisa: subtotal + vat,
      dueAt: input.dueAt,
      periodStart: input.periodStart ?? null,
      periodEnd: input.periodEnd ?? null,
      includesActivation: input.includesActivation ?? false,
      createdBy: input.createdBy,
    })
    .returning();
  return row!;
}

async function voidOpenInvoices(tx: Tx, kind: InvoiceRow["kind"], reason: string) {
  await tx
    .update(billingInvoices)
    .set({ status: "void", voidedAt: sql`now()`, voidReason: reason, updatedAt: sql`now()` })
    .where(and(eq(billingInvoices.status, "open"), eq(billingInvoices.kind, kind)));
}

export async function voidInvoice(tx: Tx, id: string, reason: string) {
  const inv = await getBillingInvoice(tx, id, { lock: true });
  if (inv.status !== "open")
    throw new BillingError("invoice_not_open", "Only an open invoice can be voided.");
  const [row] = await tx
    .update(billingInvoices)
    .set({ status: "void", voidedAt: sql`now()`, voidReason: reason, updatedAt: sql`now()` })
    .where(eq(billingInvoices.id, id))
    .returning();
  return row!;
}

/* ------------------------------------------------------------------ plan changes */

export type ChangeInput = { planCode: PlanCode; units: number; termMonths: number };

export type ChangePreview = {
  kind: "first" | "upgrade" | "downgrade" | "same";
  /** When it takes effect. */
  effective: "now" | "renewal";
  quote: Quote;
  /** Upgrade: what is owed now (after the credit for unused days). */
  proration: ReturnType<typeof prorate> | null;
  /** What the next invoice will be. */
  dueNowPaisa: number;
  unitsInUse: number;
  /** Changes of term while on a paid plan wait for the renewal. */
  termChangeAtRenewal: boolean;
};

const isPaid = (sub: SubscriptionRow) => sub.status === "active" && sub.currentPeriodEnd !== null;

async function previewFor(tx: Tx, sub: SubscriptionRow, input: ChangeInput, now: Date) {
  if (!isTermMonths(input.termMonths)) {
    throw new BillingError("invalid_request", "Choose 1, 6 or 12 months.");
  }
  const plan = await getPlan(tx, input.planCode);
  if (plan.pricePerUnitMonthPaisa === null) {
    throw new BillingError("quote_only", "Custom plans are set up by our team. Please contact us.");
  }
  const inUse = await unitsInUse(tx, plan.unit);
  if (input.units < inUse) {
    throw new BillingError(
      "units_below_usage",
      `You have ${inUse} active ${unitWord(plan, inUse)}; bill at least that many.`,
      { inUse },
    );
  }
  const today = isoDay(now);
  if (!isPaid(sub)) {
    const q = quote(plan, {
      units: input.units,
      termMonths: input.termMonths,
      today,
      includeActivation: sub.activationPaidAt === null,
    });
    const preview: ChangePreview = {
      kind: "first",
      effective: "now",
      quote: q,
      proration: null,
      dueNowPaisa: q.firstBillPaisa,
      unitsInUse: inUse,
      termChangeAtRenewal: false,
    };
    return { plan, preview };
  }
  // Paid plan: plan and units now (upgrade) or at renewal (downgrade); term always at renewal.
  const currentTerm = sub.termMonths as TermMonths;
  const samePlan = input.planCode === sub.planCode;
  const q = quote(plan, {
    units: input.units,
    termMonths: currentTerm,
    today,
    includeActivation: false,
    unitPriceOverridePaisa: samePlan ? sub.unitPricePaisa : null,
  });
  const sameTerms =
    samePlan && input.units === sub.billedUnits && input.termMonths === sub.termMonths;
  const kind = classifyChange({
    oldPeriodPaisa: sub.recurringPaisa,
    newPeriodPaisa: q.subscriptionPaisa,
    sameTerms,
  });
  const planOrUnitsChange = !samePlan || input.units !== sub.billedUnits;
  const effectiveKind =
    kind === "upgrade" && planOrUnitsChange ? "upgrade" : kind === "same" ? "same" : "downgrade";
  const proration =
    effectiveKind === "upgrade"
      ? prorate({
          periodStart: sub.currentPeriodStart ?? now,
          periodEnd: sub.currentPeriodEnd!,
          at: now,
          oldPeriodPaisa: sub.recurringPaisa,
          newPeriodPaisa: q.subscriptionPaisa,
        })
      : null;
  const due = proration && proration.netPaisa >= GATEWAY_MIN_PAISA ? proration.netPaisa : 0;
  const preview: ChangePreview = {
    kind: effectiveKind,
    effective: effectiveKind === "upgrade" ? "now" : "renewal",
    quote: q,
    proration,
    dueNowPaisa: due,
    unitsInUse: inUse,
    termChangeAtRenewal: input.termMonths !== sub.termMonths,
  };
  return { plan, preview };
}

export async function previewChange(tx: Tx, input: ChangeInput, now = new Date()) {
  const sub = await getSubscription(tx);
  return (await previewFor(tx, sub, input, now)).preview;
}

/**
 * Change plan, rooms or term.
 * - Trial (never paid): switch now and issue the first invoice (activation + term).
 * - Paid, costs more: switch now, invoice the prorated difference for the days left.
 * - Paid, costs less (or a new term): scheduled for the renewal. Nothing is removed.
 */
export async function changePlan(
  tx: Tx,
  input: ChangeInput,
  actor: { tenantId: string; userId: string | null },
  now = new Date(),
) {
  const sub = await getSubscription(tx, { lock: true });
  const { plan, preview } = await previewFor(tx, sub, input, now);
  if (preview.kind === "same") throw new BillingError("no_change", "That is your current plan.");
  const q = preview.quote;
  let invoice: InvoiceRow | null = null;

  if (preview.kind === "first") {
    await voidOpenInvoices(tx, "subscription", "Replaced by a new plan choice");
    await tx
      .update(subscriptions)
      .set({
        planCode: input.planCode,
        billedUnits: q.billedUnits,
        termMonths: q.termMonths,
        unitPricePaisa: q.unitPricePaisa,
        recurringPaisa: q.renewalPaisa,
        pendingPlanCode: null,
        pendingUnits: null,
        pendingTermMonths: null,
        status: sub.status === "cancelled" ? "trial" : sub.status,
        cancelledAt: null,
        version: sql`${subscriptions.version} + 1`,
        updatedAt: sql`now()`,
      })
      .where(eq(subscriptions.id, sub.id));
    const trialEnd =
      sub.status === "trial" && sub.trialEndsAt && sub.trialEndsAt > now ? sub.trialEndsAt : now;
    invoice = await issueInvoice(tx, {
      tenantId: actor.tenantId,
      kind: "subscription",
      planCode: input.planCode,
      termMonths: q.termMonths,
      units: q.billedUnits,
      unitPricePaisa: q.unitPricePaisa,
      lines: subscriptionLines(plan, q),
      dueAt: trialEnd,
      includesActivation: q.activationPaisa > 0,
      createdBy: actor.userId,
    });
  } else if (preview.kind === "upgrade") {
    await tx
      .update(subscriptions)
      .set({
        planCode: input.planCode,
        billedUnits: q.billedUnits,
        unitPricePaisa: q.unitPricePaisa,
        recurringPaisa: q.subscriptionPaisa,
        pendingPlanCode: null,
        pendingUnits: null,
        pendingTermMonths: preview.termChangeAtRenewal ? input.termMonths : null,
        version: sql`${subscriptions.version} + 1`,
        updatedAt: sql`now()`,
      })
      .where(eq(subscriptions.id, sub.id));
    const p = preview.proration!;
    if (preview.dueNowPaisa > 0) {
      invoice = await issueInvoice(tx, {
        tenantId: actor.tenantId,
        kind: "proration",
        planCode: input.planCode,
        termMonths: sub.termMonths as TermMonths,
        units: q.billedUnits,
        unitPricePaisa: q.unitPricePaisa,
        lines: [
          {
            code: "proration_charge",
            label: `${plan.name}: ${q.billedUnits} ${unitWord(plan, q.billedUnits)} for the ${p.remainingDays} days left`,
            amountPaisa: p.chargePaisa,
          },
          {
            code: "proration_credit",
            label: `Unused days of your previous plan`,
            amountPaisa: -p.creditPaisa,
          },
        ],
        dueAt: now,
        periodStart: now,
        periodEnd: sub.currentPeriodEnd,
        createdBy: actor.userId,
      });
    }
  } else {
    await tx
      .update(subscriptions)
      .set({
        pendingPlanCode: input.planCode,
        pendingUnits: q.billedUnits,
        pendingTermMonths: input.termMonths,
        version: sql`${subscriptions.version} + 1`,
        updatedAt: sql`now()`,
      })
      .where(eq(subscriptions.id, sub.id));
    // A renewal invoice already issued for the next period is re-priced.
    await voidOpenInvoices(tx, "renewal", "Re-issued after a plan change");
    await ensureRenewalInvoice(tx, actor, now);
  }
  return { preview, invoice, subscription: await getSubscription(tx) };
}

export async function cancelPendingChange(
  tx: Tx,
  actor: { tenantId: string; userId: string | null },
  now = new Date(),
) {
  const sub = await getSubscription(tx, { lock: true });
  if (!sub.pendingPlanCode && !sub.pendingUnits && !sub.pendingTermMonths) {
    throw new BillingError("no_change", "There is no scheduled change.");
  }
  await tx
    .update(subscriptions)
    .set({
      pendingPlanCode: null,
      pendingUnits: null,
      pendingTermMonths: null,
      version: sql`${subscriptions.version} + 1`,
      updatedAt: sql`now()`,
    })
    .where(eq(subscriptions.id, sub.id));
  await voidOpenInvoices(tx, "renewal", "Re-issued after a plan change");
  await ensureRenewalInvoice(tx, actor, now);
  return getSubscription(tx);
}

/**
 * Issue the renewal invoice once the period is within RENEWAL_NOTICE_DAYS of
 * its end. Priced with the scheduled change when there is one; a locked-in unit
 * price is kept while the plan stays the same. Safe to call repeatedly.
 */
export async function ensureRenewalInvoice(
  tx: Tx,
  actor: { tenantId: string; userId: string | null },
  now = new Date(),
): Promise<InvoiceRow | null> {
  const sub = await getSubscription(tx);
  if (!isPaid(sub)) return null;
  const end = sub.currentPeriodEnd!;
  if (now < addDaysUtc(end, -RENEWAL_NOTICE_DAYS)) return null;
  const [existing] = await tx
    .select()
    .from(billingInvoices)
    .where(
      and(
        eq(billingInvoices.kind, "renewal"),
        eq(billingInvoices.periodStart, end),
        sql`${billingInvoices.status} <> 'void'`,
      ),
    );
  if (existing) return existing;

  const planCode = sub.pendingPlanCode ?? sub.planCode;
  const plan = await getPlan(tx, planCode);
  const term = (sub.pendingTermMonths ?? sub.termMonths) as TermMonths;
  const units = sub.pendingUnits ?? sub.billedUnits;
  const samePlan = planCode === sub.planCode;
  const lockedPrice = samePlan ? sub.unitPricePaisa : null;
  if (plan.pricePerUnitMonthPaisa === null && lockedPrice === null) return null; // Custom: invoiced by hand.
  const q = quote(
    plan.pricePerUnitMonthPaisa === null ? { ...plan, pricePerUnitMonthPaisa: lockedPrice } : plan,
    {
      units,
      termMonths: term,
      today: isoDay(end),
      includeActivation: false,
      unitPriceOverridePaisa: lockedPrice,
    },
  );
  return issueInvoice(tx, {
    tenantId: actor.tenantId,
    kind: "renewal",
    planCode,
    termMonths: term,
    units: q.billedUnits,
    unitPricePaisa: q.unitPricePaisa,
    lines: subscriptionLines(plan, q),
    dueAt: end,
    periodStart: end,
    periodEnd: termEnd(end, term),
    createdBy: actor.userId,
  });
}

/* ------------------------------------------------------------------ effects of a paid invoice */

/** Marks the invoice paid and applies it to the subscription. Caller holds the invoice lock. */
export async function applyPaidInvoice(tx: Tx, inv: InvoiceRow, now = new Date()) {
  await tx
    .update(billingInvoices)
    .set({ status: "paid", paidAt: now, updatedAt: sql`now()` })
    .where(eq(billingInvoices.id, inv.id));
  const sub = await getSubscription(tx, { lock: true });
  const term = inv.termMonths as TermMonths;
  if (inv.kind === "subscription") {
    const start =
      sub.status === "trial" && sub.trialEndsAt && sub.trialEndsAt > now ? sub.trialEndsAt : now;
    const subscriptionLine = inv.lines
      .filter((l) => l.code === "subscription" || l.code === "term_discount")
      .reduce((s, l) => s + l.amountPaisa, 0);
    await tx
      .update(subscriptions)
      .set({
        status: "active",
        planCode: inv.planCode,
        billedUnits: inv.units,
        termMonths: term,
        unitPricePaisa: inv.unitPricePaisa,
        recurringPaisa: subscriptionLine,
        currentPeriodStart: start,
        currentPeriodEnd: termEnd(start, term),
        activationPaidAt: inv.includesActivation ? now : sub.activationPaidAt,
        cancelledAt: null,
        version: sql`${subscriptions.version} + 1`,
        updatedAt: sql`now()`,
      })
      .where(eq(subscriptions.id, sub.id));
  } else if (inv.kind === "renewal") {
    await tx
      .update(subscriptions)
      .set({
        status: "active",
        planCode: inv.planCode,
        billedUnits: inv.units,
        termMonths: term,
        unitPricePaisa: inv.unitPricePaisa,
        recurringPaisa: inv.subtotalPaisa,
        currentPeriodStart: inv.periodStart,
        currentPeriodEnd: inv.periodEnd,
        pendingPlanCode: null,
        pendingUnits: null,
        pendingTermMonths: null,
        version: sql`${subscriptions.version} + 1`,
        updatedAt: sql`now()`,
      })
      .where(eq(subscriptions.id, sub.id));
  }
}

/* ------------------------------------------------------------------ overview */

export async function billingOverview(
  tx: Tx,
  actor: { tenantId: string; userId: string | null },
  now = new Date(),
) {
  await ensureRenewalInvoice(tx, actor, now);
  const sub = await getSubscription(tx);
  const plan = await getPlan(tx, sub.planCode);
  const invoices = await listBillingInvoices(tx, { limit: 50 });
  const open = invoices.filter((i) => i.status === "open").sort((a, b) => +a.dueAt - +b.dueAt);
  const status = statusOf(sub, open[0]?.dueAt ?? null, now);
  return {
    subscription: sub,
    plan,
    status,
    openInvoices: open,
    invoices,
    unitsInUse: await unitsInUse(tx, plan.unit),
    today: isoDay(now),
    currentUnitPricePaisa: unitPrice(plan, isoDay(now)),
  };
}
