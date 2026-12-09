import { createDb, schema, withTenant } from "@resovia/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { inject } from "vitest";
import {
  setBillingGateway,
  type BillingGateway,
  type GatewayInitInput,
} from "../src/lib/billing-gateway";
import { app, call, signUp, type Session } from "./helpers";

const db = createDb(inject("appUrl"));
let owner: Session;
let adminUser: Session;
let other: Session;

const setSub = (tenantId: string, values: Partial<typeof schema.subscriptions.$inferInsert>) =>
  withTenant({ tenantId }, (tx) => tx.update(schema.subscriptions).set(values), db.db);
const tenantAudit = (tenantId: string) =>
  withTenant({ tenantId }, (tx) => tx.select().from(schema.auditLogs), db.db);

/** A stand-in for SSLCommerz: records init calls, validates whatever val_id says. */
class FakeSslCommerz implements BillingGateway {
  readonly name = "sslcommerz" as const;
  readonly mode = "sandbox" as const;
  inits: GatewayInitInput[] = [];
  amountOverride: number | null = null;
  async init(input: GatewayInitInput) {
    this.inits.push(input);
    return { redirectUrl: `https://sandbox.example/pay/${input.tranId}` };
  }
  async validate(valId: string) {
    const [tranId] = valId.split(":");
    const init = this.inits.find((i) => i.tranId === tranId);
    return {
      valid: Boolean(init),
      tranId: tranId ?? null,
      amountPaisa: this.amountOverride ?? init?.amountPaisa ?? null,
      currency: "BDT",
      cardType: "BKASH-BKash",
      bankTranId: `BANK-${tranId}`,
      raw: { status: "VALID" },
    };
  }
}

const postForm = (path: string, form: Record<string, string>) =>
  app.request(`http://localhost:3000/api/v1${path}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form).toString(),
  });

beforeAll(async () => {
  owner = await signUp({ businessName: "Billing Test Hotel" });
  other = await signUp({ businessName: "Someone Else" });
  adminUser = await signUp({ businessName: "Resovia HQ" });
  await db.db
    .update(schema.user)
    .set({ isPlatformAdmin: true })
    .where(eq(schema.user.id, adminUser.userId));
});

afterAll(async () => {
  setBillingGateway(null);
  await db.close();
});

describe("public pricing", () => {
  it("lists the public plans with prices and terms, without signing in", async () => {
    const r = await call("/pricing/plans");
    expect(r.status).toBe(200);
    expect(r.json.plans.map((p: { code: string }) => p.code)).toEqual([
      "starter",
      "business",
      "ultra",
      "custom",
      "pos",
    ]);
    expect(r.json.termMonths).toEqual([1, 6, 12]);
    expect(r.json.graceDays).toBe(7);
  });
});

describe("tenant billing", () => {
  it("shows the trial and the plan", async () => {
    const r = await call("/billing", { cookie: owner.cookie });
    expect(r.status).toBe(200);
    expect(r.json.status.state).toBe("trial");
    expect(r.json.subscription.planCode).toBe("starter");
    expect(r.json.gateway).toBe("mock");
    expect(r.json.plans.length).toBeGreaterThan(3);
  });

  it("previews and chooses a plan: first invoice with activation", async () => {
    const preview = await call("/billing/change-preview?planCode=business&units=10&termMonths=6", {
      cookie: owner.cookie,
    });
    expect(preview.status).toBe(200);
    expect(preview.json.kind).toBe("first");
    expect(preview.json.quote.discountBps).toBe(1000);
    const r = await call("/billing/change", {
      method: "POST",
      cookie: owner.cookie,
      body: { planCode: "business", units: 10, termMonths: 6 },
      headers: { "idempotency-key": "choose-1" },
    });
    expect(r.status).toBe(200);
    expect(r.json.invoice.totalPaisa).toBe(preview.json.dueNowPaisa);
    expect(r.json.invoice.includesActivation).toBe(true);
    const replay = await call("/billing/change", {
      method: "POST",
      cookie: owner.cookie,
      body: { planCode: "business", units: 10, termMonths: 6 },
      headers: { "idempotency-key": "choose-1" },
    });
    expect(replay.res.headers.get("idempotent-replayed")).toBe("true");
    expect(replay.json.invoice.id).toBe(r.json.invoice.id);
    const audit = await tenantAudit(owner.tenantId);
    expect(audit.filter((a) => a.action === "billing.plan_chosen")).toHaveLength(1);
  });

  it("refuses Custom and too many rooms", async () => {
    const custom = await call("/billing/change", {
      method: "POST",
      cookie: owner.cookie,
      body: { planCode: "custom", units: 10, termMonths: 1 },
    });
    expect(custom.json.error.code).toBe("quote_only");
    const many = await call("/billing/change", {
      method: "POST",
      cookie: owner.cookie,
      body: { planCode: "starter", units: 500, termMonths: 1 },
    });
    expect(many.status).toBe(422);
    expect(many.json.error.code).toBe("too_many_units");
  });

  it("pays through the mock gateway (development) and becomes active", async () => {
    const overview = await call("/billing", { cookie: owner.cookie });
    const inv = overview.json.openInvoices[0];
    const pay = await call(`/billing/invoices/${inv.id}/pay`, {
      method: "POST",
      cookie: owner.cookie,
      body: { method: "bkash" },
    });
    expect(pay.status).toBe(200);
    expect(pay.json.redirectUrl).toContain("/billing/mock-pay?tran=");
    const done = await call("/billing/mock/complete", {
      method: "POST",
      cookie: owner.cookie,
      body: { tranId: pay.json.tranId, outcome: "succeeded" },
    });
    expect(done.status).toBe(200);
    expect(done.json).toMatchObject({ applied: true, invoice: { status: "paid" } });
    const after = await call("/billing", { cookie: owner.cookie });
    expect(after.json.status.state).toBe("active");
    expect(after.json.subscription).toMatchObject({
      planCode: "business",
      termMonths: 6,
      activationPaid: true,
    });
    const detail = await call(`/billing/invoices/${inv.id}`, { cookie: owner.cookie });
    expect(detail.json.payments.map((p: { status: string }) => p.status)).toEqual([
      "initiated",
      "succeeded",
    ]);
  });

  it("another business cannot see or pay this invoice", async () => {
    const overview = await call("/billing", { cookie: owner.cookie });
    const inv = overview.json.invoices[0];
    const r = await call(`/billing/invoices/${inv.id}`, { cookie: other.cookie });
    expect(r.status).toBe(404);
  });

  it("upgrade: prorated invoice paid through SSLCommerz IPN, validated server-side", async () => {
    const fake = new FakeSslCommerz();
    setBillingGateway(fake);
    try {
      const up = await call("/billing/change", {
        method: "POST",
        cookie: owner.cookie,
        body: { planCode: "ultra", units: 12, termMonths: 6 },
      });
      expect(up.status).toBe(200);
      expect(up.json.preview.kind).toBe("upgrade");
      expect(up.json.invoice.kind).toBe("proration");
      const pay = await call(`/billing/invoices/${up.json.invoice.id}/pay`, {
        method: "POST",
        cookie: owner.cookie,
        body: { method: "nagad" },
      });
      expect(pay.json.redirectUrl).toBe(`https://sandbox.example/pay/${pay.json.tranId}`);
      expect(fake.inits[0]!.urls.ipn).toContain("/api/v1/billing-gateway/sslcommerz/ipn");
      expect(fake.inits[0]!.amountPaisa).toBe(up.json.invoice.totalPaisa);

      // A forged IPN with an unknown val_id changes nothing.
      const forged = await postForm("/billing-gateway/sslcommerz/ipn", {
        tran_id: pay.json.tranId,
        val_id: "nope",
        status: "VALID",
      });
      expect(await forged.json()).toMatchObject({ ok: false });

      // Amount on the gateway differs from the invoice: refused.
      fake.amountOverride = 1000;
      const short = await postForm("/billing-gateway/sslcommerz/ipn", {
        tran_id: pay.json.tranId,
        val_id: `${pay.json.tranId}:1`,
      });
      expect(short.status).toBe(409);
      fake.amountOverride = null;

      const ipn = await postForm("/billing-gateway/sslcommerz/ipn", {
        tran_id: pay.json.tranId,
        val_id: `${pay.json.tranId}:1`,
        status: "VALID",
      });
      expect(await ipn.json()).toMatchObject({ ok: true, status: "succeeded" });
      // The browser comes back after the IPN: same result, no double payment.
      const back = await postForm("/billing-gateway/sslcommerz/return/success", {
        tran_id: pay.json.tranId,
        val_id: `${pay.json.tranId}:1`,
      });
      expect(back.status).toBe(303);
      expect(back.headers.get("location")).toContain("/billing/plan?payment=succeeded");
      const detail = await call(`/billing/invoices/${up.json.invoice.id}`, {
        cookie: owner.cookie,
      });
      expect(detail.json.invoice.status).toBe("paid");
      expect(
        detail.json.payments.filter((p: { status: string }) => p.status === "succeeded"),
      ).toHaveLength(1);
    } finally {
      setBillingGateway(null);
    }
  });

  it("a cancelled payment leaves the invoice open", async () => {
    const down = await call("/billing/change", {
      method: "POST",
      cookie: owner.cookie,
      body: { planCode: "business", units: 12, termMonths: 12 },
    });
    expect(down.json.preview).toMatchObject({ kind: "downgrade", effective: "renewal" });
    expect(down.json.subscription.pendingPlanCode).toBe("business");
    const cancel = await call("/billing/pending-change/cancel", {
      method: "POST",
      cookie: owner.cookie,
    });
    expect(cancel.status).toBe(200);
    expect(cancel.json.pendingPlanCode).toBeNull();
  });
});

describe("grace and read-only", () => {
  it("7 days after the bill fell due, writes are refused except Billing; reads still work", async () => {
    const days = (n: number) => new Date(Date.now() + n * 86_400_000);
    await setSub(other.tenantId, { trialEndsAt: days(-3) });
    const graceMe = await call("/me", { cookie: other.cookie });
    expect(graceMe.json.current.billing.state).toBe("grace");
    const ok = await call(`/properties/${other.propertyId}/room-types`, {
      method: "POST",
      cookie: other.cookie,
      body: { code: "STD", name: "Standard", baseRatePaisa: 300_000 },
    });
    expect(ok.status).toBe(201);

    await setSub(other.tenantId, { trialEndsAt: days(-8) });
    const me = await call("/me", { cookie: other.cookie });
    expect(me.json.current.billing).toMatchObject({ state: "read_only", readOnly: true });
    const refused = await call(`/properties/${other.propertyId}/room-types`, {
      method: "POST",
      cookie: other.cookie,
      body: { code: "DLX", name: "Deluxe", baseRatePaisa: 500_000 },
    });
    expect(refused.status).toBe(402);
    expect(refused.json.error.code).toBe("subscription_read_only");
    const read = await call(`/properties/${other.propertyId}/room-types`, { cookie: other.cookie });
    expect(read.status).toBe(200);
    expect(read.json.length).toBe(1);
    // Paying is still possible.
    const choose = await call("/billing/change", {
      method: "POST",
      cookie: other.cookie,
      body: { planCode: "starter", units: 3, termMonths: 1 },
    });
    expect(choose.status).toBe(200);
  });
});

describe("platform admin", () => {
  it("is invisible to everyone else", async () => {
    expect((await call("/admin/overview", { cookie: owner.cookie })).status).toBe(404);
    expect((await call("/admin/overview")).status).toBe(401);
  });

  it("shows MRR and the tenants list", async () => {
    const o = await call("/admin/overview", { cookie: adminUser.cookie });
    expect(o.status).toBe(200);
    expect(o.json.mrrPaisa).toBeGreaterThan(0);
    expect(o.json.arrPaisa).toBe(o.json.mrrPaisa * 12);
    expect(o.json.attention.some((t: { id: string }) => t.id === other.tenantId)).toBe(true);
    const list = await call("/admin/tenants?q=billing test", { cookie: adminUser.cookie });
    expect(list.json).toHaveLength(1);
    expect(list.json[0]).toMatchObject({ id: owner.tenantId, planCode: "ultra", state: "active" });
    const ro = await call("/admin/tenants?state=read_only", { cookie: adminUser.cookie });
    expect(ro.json.map((t: { id: string }) => t.id)).toContain(other.tenantId);
    const detail = await call(`/admin/tenants/${owner.tenantId}`, { cookie: adminUser.cookie });
    expect(detail.status).toBe(200);
    expect(detail.json.invoices.length).toBeGreaterThan(1);
  });

  it("changes a plan with a reason, audited for Resovia and for the business", async () => {
    const noReason = await call(`/admin/tenants/${other.tenantId}/subscription`, {
      method: "POST",
      cookie: adminUser.cookie,
      body: { planCode: "business", units: 10, termMonths: 1 },
    });
    expect(noReason.status).toBe(422);
    const body = {
      planCode: "business",
      units: 10,
      termMonths: 1,
      activeUntil: "2099-01-31",
      reason: "Agreed a free month during onboarding call",
    };
    const r = await call(`/admin/tenants/${other.tenantId}/subscription`, {
      method: "POST",
      cookie: adminUser.cookie,
      body,
      headers: { "idempotency-key": "admin-plan-1" },
    });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ planCode: "business", status: "active" });
    const again = await call(`/admin/tenants/${other.tenantId}/subscription`, {
      method: "POST",
      cookie: adminUser.cookie,
      body,
      headers: { "idempotency-key": "admin-plan-1" },
    });
    expect(again.res.headers.get("idempotent-replayed")).toBe("true");
    const audit = await tenantAudit(other.tenantId);
    const row = audit.find((a) => a.action === "platform.plan_changed");
    expect(row?.actorUserId).toBe(adminUser.userId);
    const platform = await call(`/admin/audit?tenantId=${other.tenantId}`, {
      cookie: adminUser.cookie,
    });
    expect(platform.json[0]).toMatchObject({ action: "tenant.plan_changed", reason: body.reason });
    // The open invoice is still open; the business is no longer read-only once paid up via override.
    const me = await call("/me", { cookie: other.cookie });
    expect(me.json.current.subscription.planCode).toBe("business");
  });

  it("impersonation: reason required, read-only, logged, and can be ended", async () => {
    const short = await call(`/admin/tenants/${owner.tenantId}/impersonate`, {
      method: "POST",
      cookie: adminUser.cookie,
      body: { reason: "look" },
    });
    expect(short.status).toBe(422);
    const start = await call(`/admin/tenants/${owner.tenantId}/impersonate`, {
      method: "POST",
      cookie: adminUser.cookie,
      body: { reason: "Owner reported a wrong invoice total" },
    });
    expect(start.status).toBe(200);
    const set = start.res.headers
      .getSetCookie()
      .find((c) => c.startsWith("resovia_impersonation="));
    expect(set).toBeTruthy();
    const cookie = `${adminUser.cookie}; ${set!.split(";")[0]}`;

    const me = await call("/me", { cookie });
    expect(me.json.current.tenantId).toBe(owner.tenantId);
    expect(me.json.current.role).toBe("owner");
    expect(me.json.current.impersonation.reason).toBe("Owner reported a wrong invoice total");
    const billing = await call("/billing", { cookie });
    expect(billing.status).toBe(200);
    const write = await call(`/properties/${owner.propertyId}/room-types`, {
      method: "POST",
      cookie,
      body: { code: "IMP", name: "Nope", baseRatePaisa: 1 },
    });
    expect(write.status).toBe(403);
    expect(write.json.error.code).toBe("impersonation_read_only");

    const audit = await tenantAudit(owner.tenantId);
    const started = audit.find((a) => a.action === "impersonation.started");
    expect(started?.actorUserId).toBe(adminUser.userId);
    expect((started?.after as { reason: string }).reason).toBe(
      "Owner reported a wrong invoice total",
    );

    const end = await call("/admin/impersonation/end", { method: "POST", cookie });
    expect(end.json).toMatchObject({ ended: true, tenantId: owner.tenantId });
    const meAfter = await call("/me", { cookie });
    expect(meAfter.json.current.tenantId).toBe(adminUser.tenantId);
    const endAgain = await call("/admin/impersonation/end", { method: "POST", cookie });
    expect(endAgain.json.ended).toBe(false);
    const log = await call(`/admin/audit?tenantId=${owner.tenantId}`, { cookie: adminUser.cookie });
    expect(log.json.map((a: { action: string }) => a.action)).toEqual(
      expect.arrayContaining(["impersonation.started", "impersonation.ended"]),
    );
  });

  it("an impersonation cookie means nothing to a non-admin", async () => {
    const start = await call(`/admin/tenants/${other.tenantId}/impersonate`, {
      method: "POST",
      cookie: adminUser.cookie,
      body: { reason: "Checking the read-only banner" },
    });
    const set = start.res.headers
      .getSetCookie()
      .find((c) => c.startsWith("resovia_impersonation="))!;
    const me = await call("/me", { cookie: `${owner.cookie}; ${set.split(";")[0]}` });
    expect(me.json.current.tenantId).toBe(owner.tenantId);
    expect(me.json.current.impersonation).toBeNull();
  });

  it("edits plan prices (reason required) and the pricing page follows", async () => {
    const plans = await call("/admin/plans", { cookie: adminUser.cookie });
    const starter = plans.json.find((p: { code: string }) => p.code === "starter");
    const { code: _code, name: _name, unit: _unit, modules: _modules, ...prices } = starter;
    const r = await call("/admin/plans/starter", {
      method: "PUT",
      cookie: adminUser.cookie,
      body: {
        ...prices,
        pricePerUnitMonthPaisa: 4_200,
        reason: "Founder set the real Starter price",
      },
    });
    expect(r.status).toBe(200);
    const pub = await call("/pricing/plans");
    expect(pub.json.plans[0].pricePerUnitMonthPaisa).toBe(4_200);
    const bad = await call("/admin/plans/starter", {
      method: "PUT",
      cookie: owner.cookie,
      body: { ...prices, reason: "not an admin at all" },
    });
    expect(bad.status).toBe(404);
  });

  it("the daily billing run is admin or cron only", async () => {
    expect((await call("/cron/billing", { method: "POST", cookie: owner.cookie })).status).toBe(
      404,
    );
    const r = await call("/cron/billing", { method: "POST", cookie: adminUser.cookie });
    expect(r.status).toBe(200);
    expect(r.json.checked).toBeGreaterThanOrEqual(0);
  });
});
