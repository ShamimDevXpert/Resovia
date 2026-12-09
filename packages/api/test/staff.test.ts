import { schema, withTenant } from "@resovia/db";
import { beforeAll, describe, expect, it } from "vitest";
import { call, signUp, unique, type Session } from "./helpers";

type Member = Session & { email: string };
let owner: Member;
let hr: Member;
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
  const accepted = await call(`/invites/${token}/accept`, {
    method: "POST",
    cookie: member.cookie,
  });
  expect(accepted.status).toBe(200);
  return member;
};

const setPlan = (planCode: "starter" | "business" | "ultra") =>
  withTenant({ tenantId: owner.tenantId }, (tx) =>
    tx.update(schema.subscriptions).set({ planCode }),
  );

beforeAll(async () => {
  owner = await signUp({ businessName: "Team Test Hotel" });
  base = `/properties/${owner.propertyId}/staff`;
  hr = await join("hr");
  desk = await join("front_desk");
});

describe("Team & HR API", () => {
  it("is locked on Starter and closed to roles without staff access", async () => {
    await setPlan("starter");
    expect((await as(owner, "GET", "/overview")).status).toBe(402);
    await setPlan("business");
    expect((await as(desk, "GET", "/overview")).status).toBe(403);
    const o = await as(hr, "GET", "/overview");
    expect(o.status).toBe(200);
    expect(o.json).toMatchObject({ mode: "easy", headcount: 3, fullHrInPlan: false });
  });

  it("keeps Full HR behind the plan", async () => {
    const locked = await as(owner, "PUT", "/mode", { mode: "full" });
    expect(locked.status).toBe(402);
    expect(locked.json.error.details).toMatchObject({ feature: "hr_full", requiredPlan: "ultra" });
    expect((await as(owner, "GET", "/schedule")).status).toBe(409);
    await setPlan("ultra");
    expect((await as(desk, "PUT", "/mode", { mode: "full" })).status).toBe(403);
    const r = await as(owner, "PUT", "/mode", { mode: "full" });
    expect(r.status).toBe(200);
    expect((await as(hr, "GET", "/schedule")).status).toBe(200);
  });

  it("adds a person and marks attendance with remarks", async () => {
    const people = await as(hr, "GET", "/people");
    expect(people.status).toBe(200);
    const morning = people.json.shifts.find((s: { name: string }) => s.name === "Morning");
    expect(morning).toBeTruthy();
    const created = await as(hr, "POST", "/people", {
      name: "Imran Hasan",
      designation: "Room attendant",
      defaultShiftId: morning.id,
      weeklyOff: [],
      salary: { basis: "monthly", basePaisa: 1_800_000 },
    });
    expect(created.status).toBe(201);
    expect(created.json).toMatchObject({ employeeCode: "EMP004", propertyId: owner.propertyId });

    const day = await as(hr, "GET", "/attendance");
    const date = day.json.date as string;
    expect(day.json.summary.notMarked).toBeGreaterThanOrEqual(1);
    const mark = await as(hr, "POST", "/attendance/mark", {
      date,
      entries: [{ staffId: created.json.id, status: "present", checkIn: "08:12" }],
    });
    expect(mark.status).toBe(200);
    const after = await as(hr, "GET", `/attendance?date=${date}&q=imran`);
    expect(after.json.rows).toHaveLength(1);
    expect(after.json.rows[0].remarks).toEqual([
      { kind: "late", minutes: 12 },
      { kind: "checkout_pending" },
    ]);
    const bad = await as(hr, "POST", "/attendance/mark", {
      date,
      entries: [{ staffId: created.json.id, status: "present", checkIn: "8am" }],
    });
    expect(bad.status).toBe(422);
  });

  it("approves corrections only for someone else's request", async () => {
    const day = await as(hr, "GET", "/attendance");
    const row = day.json.rows.find(
      (r: { staff: { name: string } }) => r.staff.name === "Imran Hasan",
    );
    const req = await as(hr, "POST", "/attendance/corrections", {
      staffId: row.staff.id,
      date: day.json.date,
      status: "present",
      checkIn: "08:00",
      checkOut: "16:00",
      reason: "Clock was wrong",
    });
    expect(req.status).toBe(201);
    const own = await as(hr, "POST", `/attendance/corrections/${req.json.id}/decide`, {
      approve: true,
    });
    expect(own.status).toBe(403);
    const ok = await as(owner, "POST", `/attendance/corrections/${req.json.id}/decide`, {
      approve: true,
    });
    expect(ok.status).toBe(200);
    const list = await as(hr, "GET", "/attendance/corrections?status=approved");
    expect(list.json.corrections).toHaveLength(1);
  });

  it("exports payroll as CSV for payroll staff only", async () => {
    const day = await as(hr, "GET", "/attendance");
    const month = String(day.json.date).slice(0, 7);
    const preview = await as(hr, "GET", `/payroll?month=${month}`);
    expect(preview.status).toBe(200);
    expect(preview.json.rows.length).toBeGreaterThanOrEqual(1);
    const csv = await as(owner, "GET", `/payroll/csv?month=${month}`);
    expect(csv.status).toBe(200);
    expect(csv.res.headers.get("content-type")).toContain("text/csv");
    expect(String(csv.json)).toContain("Imran Hasan");
    expect((await as(desk, "GET", `/payroll?month=${month}`)).status).toBe(403);
  });

  it("refuses changing your own role", async () => {
    const people = await as(hr, "GET", "/people");
    const me = people.json.people.find((p: { role: string }) => p.role === "hr");
    const r = await as(hr, "PUT", `/people/${me.id}/role`, { role: "manager" });
    expect(r.status).toBe(403);
    const roles = await as(hr, "GET", "/roles");
    expect(roles.json.roles.find((x: { key: string }) => x.key === "hr").members).toHaveLength(1);
  });
});
