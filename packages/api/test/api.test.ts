import { OpenAPIHono } from "@hono/zod-openapi";
import { schema, withTenant } from "@resovia/db";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { guard, loadSession, smsOutbox } from "../src";
import { ApiError } from "../src/lib/errors";
import type { AppEnv } from "../src/types";
import { call, signUp, unique } from "./helpers";

describe("system routes", () => {
  it("GET /health reports ok with a working database", async () => {
    const { status, json } = await call("/health");
    expect(status).toBe(200);
    expect(json).toMatchObject({ status: "ok", db: "ok" });
  });

  it("GET /openapi.json is an OpenAPI 3.1 document listing the routes", async () => {
    const { status, json } = await call("/openapi.json");
    expect(status).toBe(200);
    expect(json.openapi).toBe("3.1.0");
    expect(Object.keys(json.paths)).toEqual(
      expect.arrayContaining([
        "/api/v1/health",
        "/api/v1/signup",
        "/api/v1/me",
        "/api/v1/invites",
        "/api/v1/roles",
      ]),
    );
  });

  it("unknown routes return a JSON 404", async () => {
    const { status, json } = await call("/nope");
    expect(status).toBe(404);
    expect(json.error.code).toBe("not_found");
  });
});

describe("sign-up", () => {
  it("creates the tenant, first property and Owner membership, and signs the user in", async () => {
    const s = await signUp({ businessName: "Azure Test Bay" });
    expect(s.cookie).toContain("better-auth.session_token");
    const { status, json } = await call("/me", { cookie: s.cookie });
    expect(status).toBe(200);
    expect(json.current.tenantName).toBe("Azure Test Bay");
    expect(json.current.role).toBe("owner");
    expect(json.current.properties).toHaveLength(1);
    expect(json.current.properties[0].vatBps).toBe(1500);
    expect(json.current.properties[0].serviceChargeBps).toBe(1000);
    expect(json.current.subscription.planCode).toBe("starter");
  });

  it("accepts a phone number, normalises it and sends an OTP through the SMS stub", async () => {
    const phone = `017${String(Date.now()).slice(-8)}`;
    const s = await signUp({ phone });
    const { json } = await call("/me", { cookie: s.cookie });
    expect(json.user.phoneNumber).toBe(`+88${phone}`);
    expect(smsOutbox().at(-1)?.to).toBe(`+88${phone}`);
    expect(smsOutbox().at(-1)?.text).toMatch(/Resovia code is \d{6}/);
  });

  it("rejects a sign-up with neither email nor phone", async () => {
    const { status } = await call("/signup", {
      method: "POST",
      body: { name: "X Y", password: "password123", businessName: "Nope" },
    });
    expect(status).toBe(422);
  });
});

describe("middleware chain", () => {
  it("401 without a session", async () => {
    const { status, json } = await call("/me");
    expect(status).toBe(401);
    expect(json.error.code).toBe("unauthenticated");
  });

  it("403 for a tenant the user does not belong to", async () => {
    const a = await signUp();
    const b = await signUp();
    const { status } = await call("/roles", {
      cookie: a.cookie,
      headers: { "x-tenant-id": b.tenantId },
    });
    expect(status).toBe(403);
  });

  it("402 when the plan lacks the feature, 200 once it has it", async () => {
    const s = await signUp();
    const mini = new OpenAPIHono<AppEnv>().basePath("/api/v1");
    mini.onError((err, c) =>
      err instanceof ApiError ? c.json(err.toBody(), err.status) : c.json({}, 500),
    );
    mini.use("*", async (c, next) => {
      c.set("audit", undefined);
      c.set("requestId", "test");
      await next();
    });
    mini.use("*", loadSession);
    mini.get("/ai-only", ...guard({ feature: "ai" }), (c) => c.json({ ok: true }));
    const hit = () =>
      mini.request("http://localhost/api/v1/ai-only", { headers: { cookie: s.cookie } });

    const locked = await hit();
    expect(locked.status).toBe(402);
    expect(((await locked.json()) as { error: { details: unknown } }).error.details).toMatchObject({
      feature: "ai",
      requiredPlan: "ultra",
    });

    await withTenant({ tenantId: s.tenantId }, (tx) =>
      tx.update(schema.subscriptions).set({ planCode: "ultra" }),
    );
    expect((await hit()).status).toBe(200);
  });

  it("onboarding: owner saves steps; type suggests a plan and switches the trial to it", async () => {
    const s = await signUp();
    const base = `/properties/${s.propertyId}/onboarding`;
    const type = await call(base, {
      method: "PATCH",
      cookie: s.cookie,
      body: { step: "type", type: "resort" },
    });
    expect(type.status).toBe(200);
    expect(type.json).toMatchObject({ suggestedPlan: "ultra", nextStep: "details" });

    const details = await call(base, {
      method: "PATCH",
      cookie: s.cookie,
      body: { step: "details", name: "Sea Pearl", city: "Cox's Bazar", roomCount: 18 },
    });
    expect(details.json.property).toMatchObject({ name: "Sea Pearl", roomCount: 18 });

    const settings = await call(base, {
      method: "PATCH",
      cookie: s.cookie,
      body: {
        step: "settings",
        timezone: "Asia/Dhaka",
        currency: "bdt",
        vatBps: 750,
        serviceChargeBps: 500,
      },
    });
    expect(settings.json.property).toMatchObject({
      currency: "BDT",
      vatBps: 750,
      serviceChargeBps: 500,
    });

    const done = await call(`${base}/complete`, { method: "POST", cookie: s.cookie });
    expect(done.json.property.onboardingStep).toBe("done");

    const me = await call("/me", { cookie: s.cookie });
    expect(me.json.current.subscription.planCode).toBe("ultra");
    expect(me.json.current.features).toContain("ai");

    const audit = await withTenant({ tenantId: s.tenantId }, (tx) =>
      tx.select().from(schema.auditLogs),
    );
    expect(audit.map((a) => a.action)).toEqual(
      expect.arrayContaining([
        "onboarding.type",
        "onboarding.details",
        "onboarding.settings",
        "onboarding.completed",
      ]),
    );
  });

  it("onboarding rejects a property from another tenant", async () => {
    const a = await signUp();
    const b = await signUp();
    const { status } = await call(`/properties/${b.propertyId}/onboarding`, {
      method: "PATCH",
      cookie: a.cookie,
      body: { step: "type", type: "hotel" },
    });
    expect(status).toBe(404);
  });
});

describe("invites", () => {
  it("owner invites a waiter by email; the waiter accepts and joins with that role", async () => {
    const owner = await signUp();
    const waiterEmail = `${unique("w")}@example.test`;
    const created = await call("/invites", {
      method: "POST",
      cookie: owner.cookie,
      body: { name: "Farhan", email: waiterEmail, role: "waiter" },
    });
    expect(created.status).toBe(201);
    const token = String(created.json.inviteUrl).split("/").at(-1)!;

    const info = await call(`/invites/${token}`);
    expect(info.json).toMatchObject({ role: "waiter", status: "pending", email: waiterEmail });

    const waiter = await signUp({ email: waiterEmail });
    const accepted = await call(`/invites/${token}/accept`, {
      method: "POST",
      cookie: waiter.cookie,
    });
    expect(accepted.status).toBe(200);
    expect(accepted.json).toMatchObject({ tenantId: owner.tenantId, role: "waiter" });

    const me = await call("/me", {
      cookie: waiter.cookie,
      headers: { "x-tenant-id": owner.tenantId },
    });
    expect(me.json.current.role).toBe("waiter");

    // requireRole/permission: a waiter cannot invite.
    const denied = await call("/invites", {
      method: "POST",
      cookie: waiter.cookie,
      headers: { "x-tenant-id": owner.tenantId },
      body: { email: "x@example.test", role: "kitchen" },
    });
    expect(denied.status).toBe(403);

    const again = await call(`/invites/${token}/accept`, { method: "POST", cookie: waiter.cookie });
    expect(again.status).toBe(409);
  });

  it("an invite cannot be accepted by someone it was not sent to", async () => {
    const owner = await signUp();
    const created = await call("/invites", {
      method: "POST",
      cookie: owner.cookie,
      body: { email: `${unique()}@example.test`, role: "cashier" },
    });
    const token = String(created.json.inviteUrl).split("/").at(-1)!;
    const stranger = await signUp();
    const res = await call(`/invites/${token}/accept`, { method: "POST", cookie: stranger.cookie });
    expect(res.status).toBe(403);
  });

  it("invites by phone go out through the SMS stub", async () => {
    const owner = await signUp();
    const res = await call("/invites", {
      method: "POST",
      cookie: owner.cookie,
      body: { phone: "01811223344", role: "housekeeping" },
    });
    expect(res.status).toBe(201);
    expect(res.json.phoneNumber).toBe("+8801811223344");
    expect(smsOutbox().at(-1)?.text).toContain("/accept-invite/");
  });
});

describe("idempotency and audit", () => {
  it("replays the first response for the same key and body, and writes one row and one audit entry", async () => {
    const owner = await signUp();
    const body = { email: `${unique()}@example.test`, role: "kitchen" };
    const headers = { "idempotency-key": unique("idem") };
    const first = await call("/invites", { method: "POST", cookie: owner.cookie, body, headers });
    const second = await call("/invites", { method: "POST", cookie: owner.cookie, body, headers });
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.res.headers.get("idempotent-replayed")).toBe("true");
    expect(second.json.id).toBe(first.json.id);

    const { invites, audits } = await withTenant({ tenantId: owner.tenantId }, async (tx) => ({
      invites: await tx.select().from(schema.invitations),
      audits: await tx
        .select()
        .from(schema.auditLogs)
        .where(eq(schema.auditLogs.action, "invite.created")),
    }));
    expect(invites).toHaveLength(1);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      entity: "invitation",
      entityId: first.json.id,
      actorUserId: owner.userId,
    });
  });

  it("rejects the same key with a different body", async () => {
    const owner = await signUp();
    const headers = { "idempotency-key": unique("idem") };
    await call("/invites", {
      method: "POST",
      cookie: owner.cookie,
      body: { email: "a@example.test", role: "kitchen" },
      headers,
    });
    const res = await call("/invites", {
      method: "POST",
      cookie: owner.cookie,
      body: { email: "b@example.test", role: "kitchen" },
      headers,
    });
    expect(res.status).toBe(422);
    expect(res.json.error.code).toBe("idempotency_mismatch");
  });
});
