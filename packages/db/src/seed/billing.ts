import { addDaysUtc, addMonthsUtc } from "@resovia/core/billing";
import { inArray } from "drizzle-orm";
import type { Db, Tx } from "../client";
import * as s from "../schema/index";
import { withTenant } from "../with-tenant";

/** Ultra launch price for 18 rooms (placeholder prices, see migration 0010). */
const ULTRA_UNIT = 13_000;

/**
 * The demo tenant's paid history: activation + first month two months ago,
 * last month's renewal, and the current period. Runs inside the demo tenant.
 */
export async function seedDemoBilling(tx: Tx, input: { tenantId: string; ownerUserId: string }) {
  const now = new Date();
  const start = addMonthsUtc(now, -2);
  const recurring = ULTRA_UNIT * 18;
  const mk = async (
    kind: "subscription" | "renewal",
    periodStart: Date,
    lines: s.BillingInvoiceLine[],
    activation = false,
  ) => {
    const subtotal = lines.reduce((a, l) => a + l.amountPaisa, 0);
    const [inv] = await tx
      .insert(s.billingInvoices)
      .values({
        tenantId: input.tenantId,
        kind,
        planCode: "ultra",
        termMonths: 1,
        units: 18,
        unitPricePaisa: ULTRA_UNIT,
        lines,
        subtotalPaisa: subtotal,
        totalPaisa: subtotal,
        includesActivation: activation,
        dueAt: periodStart,
        periodStart,
        periodEnd: addMonthsUtc(periodStart, 1),
        issuedAt: addDaysUtc(periodStart, -3),
        status: "paid",
        paidAt: addDaysUtc(periodStart, -1),
        createdBy: input.ownerUserId,
      })
      .returning();
    const tranId = `SEED${inv!.id.replace(/-/g, "").slice(0, 20)}`;
    for (const status of ["initiated", "succeeded"] as const) {
      await tx.insert(s.billingPayments).values({
        tenantId: input.tenantId,
        invoiceId: inv!.id,
        tranId,
        gateway: "sslcommerz",
        method: "bkash",
        status,
        amountPaisa: subtotal,
        gatewayRef: status === "succeeded" ? "demo" : null,
        cardType: status === "succeeded" ? "BKASH-BKash" : null,
        actorUserId: input.ownerUserId,
        createdAt: addDaysUtc(periodStart, -1),
      });
    }
  };
  const sub = (label: string) => ({ code: "subscription", label, amountPaisa: recurring });
  await mk(
    "subscription",
    start,
    [
      sub("Ultra: 18 rooms × ৳130 × 1 month"),
      { code: "activation", label: "Activation (one time)", amountPaisa: 900_000 },
    ],
    true,
  );
  await mk("renewal", addMonthsUtc(start, 1), [sub("Ultra: 18 rooms × ৳130 × 1 month")]);
  return {
    termMonths: 1,
    billedUnits: 18,
    unitPricePaisa: ULTRA_UNIT,
    recurringPaisa: recurring,
    activationPaidAt: addDaysUtc(start, -1),
    currentPeriodStart: addMonthsUtc(start, 2),
    currentPeriodEnd: addMonthsUtc(start, 3),
  };
}

/** Fixed ids so a re-seed replaces them. */
export const DEMO_PLATFORM_TENANTS = [
  {
    id: "b1110000-0000-4000-8000-0000000000b1",
    name: "Coxview Guesthouse",
    type: "guesthouse" as const,
    plan: "starter" as const,
    units: 8,
    state: "active",
  },
  {
    id: "b1110000-0000-4000-8000-0000000000b2",
    name: "Sreemangal Tea Resort",
    type: "resort" as const,
    plan: "business" as const,
    units: 24,
    state: "trial",
  },
  {
    id: "b1110000-0000-4000-8000-0000000000b3",
    name: "Gulshan Bistro",
    type: "restaurant" as const,
    plan: "pos" as const,
    units: 1,
    state: "grace",
  },
  {
    id: "b1110000-0000-4000-8000-0000000000b4",
    name: "Old Town Inn",
    type: "hotel" as const,
    plan: "business" as const,
    units: 14,
    state: "read_only",
  },
];

/**
 * A few small businesses so Platform Admin has something to show: one paying,
 * one on trial, one in its grace week and one read-only.
 */
export async function seedPlatformDemo(db: Db) {
  await db.delete(s.tenants).where(
    inArray(
      s.tenants.id,
      DEMO_PLATFORM_TENANTS.map((t) => t.id),
    ),
  );
  const now = new Date();
  const prices = { starter: 3_000, business: 7_500, pos: 120_000 } as const;
  for (const t of DEMO_PLATFORM_TENANTS) {
    await withTenant(
      { tenantId: t.id },
      async (tx) => {
        await tx
          .insert(s.tenants)
          .values({ id: t.id, name: t.name, slug: `demo-${t.id.slice(-2)}` });
        await tx.insert(s.properties).values({
          tenantId: t.id,
          type: t.type,
          name: t.name,
          slug: "main",
          roomCount: t.plan === "pos" ? 0 : t.units,
          onboardingStep: "done",
          onboardingCompletedAt: now,
        });
        const unit = prices[t.plan];
        const recurring = unit * t.units;
        const periodEnd =
          t.state === "active"
            ? addDaysUtc(now, 20)
            : t.state === "grace"
              ? addDaysUtc(now, -3)
              : addDaysUtc(now, -12);
        await tx.insert(s.subscriptions).values({
          tenantId: t.id,
          planCode: t.plan,
          status: t.state === "trial" ? "trial" : "active",
          roomCount: t.units,
          billedUnits: t.units,
          termMonths: 1,
          unitPricePaisa: unit,
          recurringPaisa: recurring,
          trialEndsAt: t.state === "trial" ? addDaysUtc(now, 9) : addDaysUtc(now, -60),
          currentPeriodStart: t.state === "trial" ? null : addMonthsUtc(periodEnd, -1),
          currentPeriodEnd: t.state === "trial" ? null : periodEnd,
          activationPaidAt: t.state === "trial" ? null : addDaysUtc(now, -60),
        });
        if (t.state === "grace" || t.state === "read_only") {
          await tx.insert(s.billingInvoices).values({
            tenantId: t.id,
            kind: "renewal",
            planCode: t.plan,
            termMonths: 1,
            units: t.units,
            unitPricePaisa: unit,
            lines: [{ code: "subscription", label: "Renewal", amountPaisa: recurring }],
            subtotalPaisa: recurring,
            totalPaisa: recurring,
            dueAt: periodEnd,
            periodStart: periodEnd,
            periodEnd: addMonthsUtc(periodEnd, 1),
            issuedAt: addDaysUtc(periodEnd, -7),
          });
        }
      },
      db,
    );
  }
}
