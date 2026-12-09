import { beforeAll, describe, expect, it } from "vitest";
import { emailOutbox } from "../src/lib/email";
import { call, signUp, unique, type Session } from "./helpers";

type Member = Session & { email: string };
let owner: Member;
let desk: Member;
let base = "";

const as = (who: Member, method: string, path: string, body?: unknown) =>
  call(`${base}${path}`, {
    method,
    cookie: who.cookie,
    body,
    headers: { "x-tenant-id": owner.tenantId },
  });

const join = async (role: string): Promise<Member> => {
  const email = `${unique(role)}@example.test`;
  const created = await call("/invites", {
    method: "POST",
    cookie: owner.cookie,
    body: { name: `${role} person`, email, role },
  });
  expect(created.status).toBe(201);
  const token = String(created.json.inviteUrl).split("/").at(-1)!;
  const member = await signUp({ email });
  expect(
    (await call(`/invites/${token}/accept`, { method: "POST", cookie: member.cookie })).status,
  ).toBe(200);
  return member;
};

const iso = (d: Date) => d.toISOString().slice(0, 10);

beforeAll(async () => {
  owner = await signUp({ businessName: "Insights Test Hotel" });
  base = `/properties/${owner.propertyId}`;
  const type = await as(owner, "POST", "/room-types", {
    code: "STD",
    name: "Standard",
    baseRatePaisa: 300_000,
  });
  for (const number of ["301", "302"]) {
    await as(owner, "POST", "/rooms", { roomTypeId: type.json.id, number, floor: 3 });
  }
  desk = await join("front_desk");
});

describe("dashboard", () => {
  it("needs a session", async () => {
    expect((await call(`${base}/dashboard`)).status).toBe(401);
  });

  it("returns today's picture with the sections the role may see", async () => {
    const res = await as(owner, "GET", "/dashboard");
    expect(res.status).toBe(200);
    expect(res.json.user.name).toBe("Test Owner");
    expect(res.json.businessDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(res.json.hotel.rooms.total).toBe(2);
    expect(res.json.hotel.week).toHaveLength(7);
    expect(res.json.restaurant).toBeNull(); // Starter has no restaurant
    expect(res.json.money).toEqual({ paymentsTodayPaisa: 0 });
    expect(Array.isArray(res.json.priorities)).toBe(true);
  });

  it("is open to the front desk", async () => {
    expect((await as(desk, "GET", "/dashboard")).status).toBe(200);
  });
});

describe("reports", () => {
  const today = iso(new Date());
  const from = iso(new Date(Date.now() - 6 * 86_400_000));

  it("needs reports:read", async () => {
    expect((await as(desk, "GET", `/reports/occupancy?from=${from}&to=${today}`)).status).toBe(403);
  });

  it("returns occupancy with ADR and RevPAR per day", async () => {
    const res = await as(owner, "GET", `/reports/occupancy?from=${from}&to=${today}`);
    expect(res.status).toBe(200);
    expect(res.json.days).toHaveLength(7);
    expect(res.json.total).toMatchObject({ available: 14, sold: 0, occupancyBps: 0, adrPaisa: 0 });
  });

  it("serves every report kind, and refuses POS items without the restaurant module", async () => {
    for (const kind of ["revenue", "payments", "cashbox"]) {
      expect((await as(owner, "GET", `/reports/${kind}?from=${from}&to=${today}`)).status).toBe(
        200,
      );
    }
    expect((await as(owner, "GET", `/reports/pos-items?from=${from}&to=${today}`)).status).toBe(
      402,
    );
    expect((await as(owner, "GET", `/reports/nope?from=${from}&to=${today}`)).status).toBe(422);
  });

  it("downloads CSV with a BOM, in Bangla on request", async () => {
    const res = await as(owner, "GET", `/reports/occupancy/csv?from=${from}&to=${today}&lang=bn`);
    expect(res.status).toBe(200);
    expect(res.res.headers.get("content-type")).toContain("text/csv");
    expect(res.res.headers.get("content-disposition")).toContain(
      `resovia-occupancy-${from}-to-${today}.csv`,
    );
    const text = String(res.json);
    expect(text.split("\r\n")[0]).toContain("তারিখ");
    expect(text.trim().split("\r\n")).toHaveLength(9); // header + 7 days + total
  });

  it("refuses a range over a year", async () => {
    const res = await as(owner, "GET", `/reports/occupancy?from=2024-01-01&to=${today}`);
    expect(res.status).toBe(422);
  });
});

describe("night audit", () => {
  it("shows the status to readers and refuses a run from the front desk", async () => {
    const res = await as(owner, "GET", "/night-audit");
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ auditTime: "02:00", dailyReportEmail: true, runs: [] });
    expect((await as(desk, "POST", "/night-audit/run", {})).status).toBe(403);
  });

  it("validates settings", async () => {
    expect((await as(owner, "PATCH", "/night-audit/settings", { auditTime: "7pm" })).status).toBe(
      422,
    );
    const res = await as(owner, "PATCH", "/night-audit/settings", { auditTime: "00:00" });
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ auditTime: "00:00", dailyReportEmail: true });
  });

  it("runs once per business date and emails the owner", async () => {
    const before = emailOutbox().length;
    const first = await as(owner, "POST", "/night-audit/run", {});
    expect(first.status).toBe(200);
    expect(first.json).toMatchObject({ outcome: "completed", email: { sent: 1 } });
    const closed = first.json.summary.businessDate;
    const mail = emailOutbox()
      .slice(before)
      .find((m) => m.to === owner.email);
    expect(mail?.subject).toContain(`daily report for ${closed}`);
    expect(mail?.html).toContain("<!doctype html>");

    const again = await as(owner, "POST", "/night-audit/run", { businessDate: closed });
    expect(again.status).toBe(200);
    expect(again.json).toMatchObject({
      outcome: "already_done",
      runId: first.json.runId,
      email: { sent: 0 },
    });

    // The next date is not due until its audit time tomorrow.
    const next = await as(owner, "POST", "/night-audit/run", {});
    expect(next.status).toBe(409);
    expect(next.json.error.code).toBe("not_due");

    const status = await as(owner, "GET", "/night-audit");
    expect(status.json.runs).toHaveLength(1);
    expect(status.json.runs[0]).toMatchObject({ status: "completed", trigger: "manual" });
    expect(status.json.openBusinessDate > closed).toBe(true);
  });
});
