import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  BillingError,
  activeImpersonation,
  adminSetSubscription,
  billingOverview,
  billingPaymentTenant,
  cancelPendingChange,
  changePlan,
  endImpersonation,
  ensureRenewalInvoice,
  getSubscription,
  listPlans,
  listPlatformAudit,
  loadBillingStatus,
  markInvoicePaidManually,
  platformCollected,
  platformTenants,
  previewChange,
  recordBillingPaymentOutcome,
  startBillingPayment,
  startImpersonation,
  tenantsDueForRenewal,
  updatePlanPrices,
  writePlatformAudit,
} from "../src/billing/index";
import { createDb } from "../src/client";
import * as s from "../src/schema/index";
import { withTenant, withUser } from "../src/with-tenant";
import { TEST_APP_URL, TEST_OWNER_URL } from "./env";

const app = createDb(TEST_APP_URL);
const owner = createDb(TEST_OWNER_URL);

const T = randomUUID();
const OTHER = randomUUID();
const OWNER = `owner-${T}`;
const ADMIN = `admin-${T}`;
const actor = { tenantId: T, userId: OWNER };
const inTenant = <R>(fn: Parameters<typeof withTenant<R>>[1], tenantId = T) =>
  withTenant({ tenantId, userId: OWNER }, fn, app.db);
const asAdmin = <R>(fn: Parameters<typeof withUser<R>>[1], userId = ADMIN) =>
  withUser({ userId }, fn, app.db);

const day = 86_400_000;
const NOW = new Date("2026-12-09T06:00:00Z");
const at = (days: number) => new Date(NOW.getTime() + days * day);

const expectCode = async (promise: Promise<unknown>, code: string) => {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(BillingError);
  expect((err as BillingError).code).toBe(code);
};

async function addRooms(tenantId: string, propertyId: string, n: number) {
  const [rt] = await owner.db
    .insert(s.roomTypes)
    .values({
      tenantId,
      propertyId,
      name: `Type ${randomUUID().slice(0, 4)}`,
      code: randomUUID().slice(0, 4),
      baseRatePaisa: 100000,
    })
    .returning();
  for (let i = 0; i < n; i++) {
    await owner.db
      .insert(s.rooms)
      .values({ tenantId, propertyId, roomTypeId: rt!.id, number: `${randomUUID().slice(0, 6)}` });
  }
}

beforeAll(async () => {
  const db = owner.db;
  for (const [id, email, admin] of [
    [OWNER, `${OWNER}@x.test`, false],
    [ADMIN, `${ADMIN}@x.test`, true],
  ] as const) {
    await db.insert(s.user).values({ id, name: id, email, isPlatformAdmin: admin });
  }
  for (const id of [T, OTHER]) {
    await db.insert(s.tenants).values({ id, name: `Biz ${id.slice(0, 4)}`, slug: `b-${id}` });
    await db.insert(s.subscriptions).values({
      tenantId: id,
      planCode: "starter",
      status: "trial",
      trialEndsAt: at(5),
    });
  }
  const [p] = await db
    .insert(s.properties)
    .values({ tenantId: T, type: "hotel", name: "Azure", slug: "main" })
    .returning();
  await addRooms(T, p!.id, 12);
  const [ownerRole] = await db
    .select()
    .from(s.roles)
    .where(sql`${s.roles.key} = 'owner' and ${s.roles.tenantId} is null`);
  await db.insert(s.memberships).values({ tenantId: T, userId: OWNER, roleId: ownerRole!.id });
});

afterAll(async () => {
  await app.close();
  await owner.close();
});

describe("plans table", () => {
  it("is seeded with placeholder prices and readable by the app role", async () => {
    const plans = await inTenant((tx) => listPlans(tx));
    const codes = plans.map((p) => p.code);
    expect(codes).toEqual(["starter", "business", "ultra", "custom", "pos"]);
    const business = plans.find((p) => p.code === "business")!;
    expect(business.pricePerUnitMonthPaisa).toBe(9500);
    expect(business.discount6mBps).toBe(1000);
    expect(business.discount12mBps).toBe(2500);
    expect(plans.find((p) => p.code === "custom")!.pricePerUnitMonthPaisa).toBeNull();
    expect(plans.find((p) => p.code === "pos")!.unit).toBe("outlet");
    expect(business.modules).toContain("restaurant");
  });
  it("cannot be written by the app role directly", async () => {
    await expect(
      inTenant((tx) => tx.update(s.plans).set({ pricePerRoomMonthPaisa: 1 })),
    ).rejects.toThrow();
  });
});

describe("trial → first invoice → paid", () => {
  it("refuses fewer rooms than the business runs", async () => {
    await expectCode(
      inTenant((tx) => previewChange(tx, { planCode: "business", units: 10, termMonths: 1 }, NOW)),
      "units_below_usage",
    );
  });
  it("refuses Custom (quote only)", async () => {
    await expectCode(
      inTenant((tx) =>
        changePlan(tx, { planCode: "custom", units: 12, termMonths: 1 }, actor, NOW),
      ),
      "quote_only",
    );
  });
  it("choosing a plan on trial switches it now and issues activation + 6 months", async () => {
    const r = await inTenant((tx) =>
      changePlan(tx, { planCode: "business", units: 12, termMonths: 6 }, actor, NOW),
    );
    expect(r.preview.kind).toBe("first");
    // 12 rooms × ৳75 launch × 6 = ৳5,400, −10% = ৳4,860; activation launch ৳3,500.
    expect(r.invoice!.subtotalPaisa).toBe(486000 + 350000);
    expect(r.invoice!.totalPaisa).toBe(836000);
    expect(r.invoice!.number).toMatch(/^RSV-\d{4}-\d{5}$/);
    expect(r.invoice!.dueAt.toISOString()).toBe(at(5).toISOString());
    expect(r.subscription.planCode).toBe("business");
    expect(r.subscription.status).toBe("trial");
    expect(r.subscription.recurringPaisa).toBe(486000);
  });
  it("choosing again replaces the open invoice", async () => {
    const r = await inTenant((tx) =>
      changePlan(tx, { planCode: "business", units: 12, termMonths: 1 }, actor, NOW),
    );
    const all = await inTenant((tx) => tx.select().from(s.billingInvoices));
    expect(all.filter((i) => i.status === "open")).toHaveLength(1);
    expect(all.filter((i) => i.status === "void")).toHaveLength(1);
    expect(r.invoice!.totalPaisa).toBe(90000 + 350000);
  });
  it("a gateway success pays the invoice once and starts the period at the trial end", async () => {
    const inv = (await inTenant((tx) => billingOverview(tx, actor, NOW))).openInvoices[0]!;
    const { payment } = await inTenant((tx) =>
      startBillingPayment(tx, {
        tenantId: T,
        invoiceId: inv.id,
        gateway: "mock",
        method: "bkash",
        actorUserId: OWNER,
      }),
    );
    expect(await billingPaymentTenant(app.db as never, payment.tranId)).toBe(T);
    await expectCode(
      inTenant((tx) =>
        recordBillingPaymentOutcome(
          tx,
          { tranId: payment.tranId, status: "succeeded", amountPaisa: 1 },
          NOW,
        ),
      ),
      "amount_mismatch",
    );
    const first = await inTenant((tx) =>
      recordBillingPaymentOutcome(
        tx,
        {
          tranId: payment.tranId,
          status: "succeeded",
          amountPaisa: inv.totalPaisa,
          gatewayRef: "VAL1",
        },
        NOW,
      ),
    );
    expect(first).toMatchObject({ replay: false, applied: true });
    expect(first.invoice.status).toBe("paid");
    const again = await inTenant((tx) =>
      recordBillingPaymentOutcome(
        tx,
        { tranId: payment.tranId, status: "succeeded", amountPaisa: inv.totalPaisa },
        NOW,
      ),
    );
    expect(again).toMatchObject({ replay: true, applied: false });
    const sub = await inTenant((tx) => getSubscription(tx));
    expect(sub.status).toBe("active");
    expect(sub.activationPaidAt).not.toBeNull();
    expect(sub.currentPeriodStart!.toISOString()).toBe(at(5).toISOString());
    expect(sub.currentPeriodEnd!.toISOString()).toBe("2027-01-14T06:00:00.000Z");
  });
  it("payments are append-only for the app role", async () => {
    await expect(
      inTenant((tx) => tx.update(s.billingPayments).set({ note: "x" })),
    ).rejects.toThrow();
    await expect(inTenant((tx) => tx.delete(s.billingPayments))).rejects.toThrow();
    await expect(
      inTenant((tx) => tx.update(s.billingInvoices).set({ totalPaisa: 1 })),
    ).rejects.toThrow();
  });
  it("tenants cannot see each other's invoices", async () => {
    expect(await inTenant((tx) => tx.select().from(s.billingInvoices), OTHER)).toHaveLength(0);
  });
});

describe("upgrade, downgrade and renewal", () => {
  const mid = new Date("2026-12-30T06:00:00Z"); // 15 of 31 days left
  const late = new Date("2027-01-08T06:00:00Z"); // inside the 7-day renewal notice
  it("an upgrade switches now with a prorated invoice", async () => {
    const r = await inTenant((tx) =>
      changePlan(tx, { planCode: "ultra", units: 12, termMonths: 1 }, actor, mid),
    );
    expect(r.preview.kind).toBe("upgrade");
    // Old ৳900 / period, new 12 × ৳130 = ৳1,560. 15/31 days.
    const p = r.preview.proration!;
    expect(p.totalDays).toBe(31);
    expect(p.remainingDays).toBe(15);
    expect(r.invoice!.kind).toBe("proration");
    expect(r.invoice!.totalPaisa).toBe(p.chargePaisa - p.creditPaisa);
    expect(r.subscription.planCode).toBe("ultra");
    expect(r.subscription.recurringPaisa).toBe(156000);
  });
  it("a downgrade waits for the renewal and re-prices the renewal invoice", async () => {
    const r = await inTenant((tx) =>
      changePlan(tx, { planCode: "business", units: 12, termMonths: 12 }, actor, late),
    );
    expect(r.preview.kind).toBe("downgrade");
    expect(r.preview.effective).toBe("renewal");
    expect(r.subscription.planCode).toBe("ultra");
    expect(r.subscription.pendingPlanCode).toBe("business");
    expect(r.subscription.pendingTermMonths).toBe(12);
    const renewal = await inTenant((tx) =>
      tx.select().from(s.billingInvoices).where(eq(s.billingInvoices.kind, "renewal")),
    );
    const open = renewal.filter((i) => i.status === "open");
    expect(open).toHaveLength(1);
    // 12 × ৳95 list (launch over by the renewal? no: launch runs to 2027-06-30) → ৳75 × 12 × 12 −25%.
    expect(open[0]!.subtotalPaisa).toBe(Math.round(7500 * 12 * 12 * 0.75));
    expect(open[0]!.planCode).toBe("business");
  });
  it("cancelling the scheduled change re-issues the renewal on the current plan", async () => {
    await inTenant((tx) => cancelPendingChange(tx, actor, late));
    const open = await inTenant((tx) =>
      tx
        .select()
        .from(s.billingInvoices)
        .where(sql`kind = 'renewal' and status = 'open'`),
    );
    expect(open).toHaveLength(1);
    expect(open[0]!.planCode).toBe("ultra");
    expect(open[0]!.totalPaisa).toBe(156000);
  });
  it("renewal is issued once", async () => {
    expect(await inTenant((tx) => ensureRenewalInvoice(tx, actor, mid))).toBeNull();
    const a = await inTenant((tx) => ensureRenewalInvoice(tx, actor, late));
    const b = await inTenant((tx) => ensureRenewalInvoice(tx, actor, late));
    expect(a!.id).toBe(b!.id);
  });
  it("unpaid: grace for 7 days after the due date, then read-only", async () => {
    const prorationDue = mid;
    const s1 = await inTenant((tx) =>
      loadBillingStatus(tx, new Date(prorationDue.getTime() + 6 * day)),
    );
    expect(s1.status!.state).toBe("grace");
    const s2 = await inTenant((tx) =>
      loadBillingStatus(tx, new Date(prorationDue.getTime() + 7 * day)),
    );
    expect(s2.status).toMatchObject({ state: "read_only", readOnly: true });
  });
  it("paying the renewal moves the period on", async () => {
    const overview = await inTenant((tx) => billingOverview(tx, actor, late));
    expect(overview.status.state).toBe("read_only");
    for (const inv of overview.openInvoices) {
      await inTenant((tx) =>
        markInvoicePaidManually(
          tx,
          {
            tenantId: T,
            invoiceId: inv.id,
            method: "bank",
            reference: "BRAC-123",
            actorUserId: ADMIN,
          },
          late,
        ),
      );
    }
    const sub = await inTenant((tx) => getSubscription(tx));
    expect(sub.currentPeriodStart!.toISOString()).toBe("2027-01-14T06:00:00.000Z");
    expect(sub.currentPeriodEnd!.toISOString()).toBe("2027-02-14T06:00:00.000Z");
    const st = await inTenant((tx) => loadBillingStatus(tx, late));
    expect(st.status!.state).toBe("active");
  });
});

describe("platform", () => {
  it("only platform admins can list tenants", async () => {
    await expect(asAdmin((tx) => platformTenants(tx), OWNER)).rejects.toThrow();
    const rows = await asAdmin((tx) => platformTenants(tx));
    const mine = rows.find((r) => r.tenant_id === T)!;
    expect(mine.plan_code).toBe("ultra");
    expect(mine.owner_email).toBe(`${OWNER}@x.test`);
    expect(mine.property_count).toBe(1);
    const collected = await asAdmin((tx) => platformCollected(tx, new Date("2026-01-01")));
    expect(collected.reduce((a, b) => a + b.collectedPaisa, 0)).toBeGreaterThan(0);
  });
  it("price edits go through the admin-only function", async () => {
    const input = {
      pricePerUnitMonthPaisa: 4500,
      launchPricePerUnitMonthPaisa: null,
      launchEndsOn: null,
      activationFeePaisa: 0,
      launchActivationFeePaisa: null,
      bookingCommissionBps: 0,
      minUnits: 1,
      maxUnits: 30,
      discount6mBps: 1000,
      discount12mBps: 2500,
      isPublic: true,
    };
    await expect(asAdmin((tx) => updatePlanPrices(tx, "starter", input), OWNER)).rejects.toThrow();
    await asAdmin((tx) => updatePlanPrices(tx, "starter", input));
    const plans = await inTenant((tx) => listPlans(tx));
    expect(plans.find((p) => p.code === "starter")!.pricePerUnitMonthPaisa).toBe(4500);
  });
  it("impersonation sessions are admin-only and expire", async () => {
    await expect(
      asAdmin(
        (tx) =>
          startImpersonation(tx, {
            adminUserId: OWNER,
            tenantId: T,
            reason: "Checking a bug report",
          }),
        OWNER,
      ),
    ).rejects.toThrow();
    const sess = await asAdmin((tx) =>
      startImpersonation(
        tx,
        { adminUserId: ADMIN, tenantId: T, reason: "Checking a bug report" },
        NOW,
      ),
    );
    expect(await asAdmin((tx) => activeImpersonation(tx, sess.id, ADMIN, at(0.01)))).not.toBeNull();
    expect(await asAdmin((tx) => activeImpersonation(tx, sess.id, ADMIN, at(1)))).toBeNull();
    await asAdmin((tx) => endImpersonation(tx, sess.id, ADMIN, NOW));
    expect(await asAdmin((tx) => activeImpersonation(tx, sess.id, ADMIN, NOW))).toBeNull();
    await expectCode(
      asAdmin((tx) => startImpersonation(tx, { adminUserId: ADMIN, tenantId: T, reason: "short" })),
      "invalid_request",
    );
  });
  it("platform audit is admin-only and insert-only", async () => {
    await asAdmin((tx) =>
      writePlatformAudit(tx, { actorUserId: ADMIN, action: "test", tenantId: T, reason: "r" }),
    );
    await expect(
      asAdmin((tx) => writePlatformAudit(tx, { actorUserId: OWNER, action: "test" }), OWNER),
    ).rejects.toThrow();
    expect((await asAdmin((tx) => listPlatformAudit(tx, { tenantId: T }))).length).toBeGreaterThan(
      0,
    );
    expect(await asAdmin((tx) => listPlatformAudit(tx), OWNER)).toHaveLength(0);
    await expect(asAdmin((tx) => tx.delete(s.platformAuditLogs))).rejects.toThrow();
  });
  it("admin override sets the plan now without an invoice", async () => {
    const before = (await inTenant((tx) => tx.select().from(s.billingInvoices))).length;
    const r = await inTenant(
      (tx) =>
        adminSetSubscription(
          tx,
          {
            planCode: "custom",
            units: 40,
            termMonths: 12,
            recurringPaisa: 5_000_000,
            customFeatures: ["ai"],
            activeUntil: "2027-12-31",
          },
          NOW,
        ),
      OTHER,
    );
    expect(r.after).toMatchObject({
      planCode: "custom",
      status: "active",
      recurringPaisa: 5_000_000,
    });
    expect(r.after.currentPeriodEnd!.toISOString()).toBe("2027-12-31T17:59:59.000Z");
    expect((await inTenant((tx) => tx.select().from(s.billingInvoices))).length).toBe(before);
    await expectCode(
      inTenant(
        (tx) => adminSetSubscription(tx, { planCode: "custom", units: 1, termMonths: 1 }, NOW),
        OTHER,
      ),
      "invalid_request",
    );
  });
  it("lists tenants due for renewal", async () => {
    const due = await tenantsDueForRenewal(app.db, new Date("2027-03-01"));
    expect(due).toContain(T);
  });
});
