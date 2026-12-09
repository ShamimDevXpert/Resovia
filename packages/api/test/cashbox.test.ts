import { schema, withTenant } from "@resovia/db";
import { beforeAll, describe, expect, it } from "vitest";
import { call, signUp, unique, type Session } from "./helpers";

type Member = Session & { email: string };
let owner: Member;
let desk: Member;
let manager: Member;
let waiter: Member;
let base: string;
let frontDesk = "";
let restaurant = "";
const tk = (n: number) => n * 100;

const as = (
  who: Member,
  method: string,
  path: string,
  body?: unknown,
  headers?: Record<string, string>,
) =>
  call(`${base}${path}`, {
    method,
    cookie: who.cookie,
    body,
    headers: { "x-tenant-id": owner.tenantId, ...headers },
  });

const join = async (role: string): Promise<Member> => {
  const email = `${unique(role)}@example.test`;
  const created = await call("/invites", {
    method: "POST",
    cookie: owner.cookie,
    body: { name: role, email, role },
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

beforeAll(async () => {
  owner = await signUp({ businessName: "Cashbox Test Resort" });
  base = `/properties/${owner.propertyId}`;
  await withTenant({ tenantId: owner.tenantId }, (tx) =>
    tx
      .insert(schema.outlets)
      .values({ tenantId: owner.tenantId, propertyId: owner.propertyId, name: "Ocean Table" }),
  );
  desk = await join("front_desk");
  manager = await join("manager");
  waiter = await join("waiter");
});

describe("cashbox API", () => {
  it("needs a session and the cashbox permission", async () => {
    expect((await call(`${base}/cashbox/today`)).status).toBe(401);
    const denied = await as(waiter, "GET", "/cashbox/today");
    expect(denied.status).toBe(403);
  });

  it("sets up drawers once and shows an empty Today", async () => {
    const setup = await as(owner, "POST", "/cashbox/setup");
    expect(setup.status).toBe(200);
    expect(setup.json.created).toHaveLength(2);
    expect((await as(owner, "POST", "/cashbox/setup")).json.created).toHaveLength(0);
    const today = await as(desk, "GET", "/cashbox/today");
    expect(today.status).toBe(200);
    expect(today.json.cashbox).toMatchObject({ kind: "front_desk", session: null });
    expect(today.json.cashboxes).toHaveLength(2);
    frontDesk = today.json.cashbox.id;
    restaurant = today.json.cashboxes.find((b: { kind: string }) => b.kind === "restaurant").id;
    expect(today.json.varianceLimitPaisa).toBe(tk(500));
  });

  it("refuses cash in before the drawer is open", async () => {
    const res = await as(desk, "POST", `/cashbox/${frontDesk}/entries`, {
      direction: "in",
      category: "other_services",
      amountPaisa: tk(100),
    });
    expect(res.status).toBe(409);
    expect(res.json.error.code).toBe("cashbox_not_open");
  });

  it("opens with a float and runs a day of cash in and out", async () => {
    const opened = await as(desk, "POST", `/cashbox/${frontDesk}/open`, { floatPaisa: tk(5000) });
    expect(opened.status).toBe(201);
    expect((await as(desk, "POST", `/cashbox/${frontDesk}/open`, { floatPaisa: 0 })).status).toBe(
      409,
    );
    const key = { "idempotency-key": unique("k") };
    const first = await as(
      desk,
      "POST",
      `/cashbox/${frontDesk}/entries`,
      { direction: "in", category: "other_services", amountPaisa: tk(2500), note: "Spa" },
      key,
    );
    expect(first.status).toBe(201);
    // Same idempotency key: same answer, no second entry.
    const replay = await as(
      desk,
      "POST",
      `/cashbox/${frontDesk}/entries`,
      { direction: "in", category: "other_services", amountPaisa: tk(2500), note: "Spa" },
      key,
    );
    expect(replay.json.entryId).toBe(first.json.entryId);
    const out = await as(desk, "POST", `/cashbox/${frontDesk}/entries`, {
      direction: "out",
      category: "petty_expense",
      amountPaisa: tk(850),
    });
    expect(out.status).toBe(201);
    const bad = await as(desk, "POST", `/cashbox/${frontDesk}/entries`, {
      direction: "in",
      category: "room_payment",
      amountPaisa: tk(1),
    });
    expect(bad.status).toBe(422);

    const today = await as(desk, "GET", "/cashbox/today");
    expect(today.json.totals).toMatchObject({
      floatPaisa: tk(5000),
      cashInPaisa: tk(2500),
      cashOutPaisa: tk(850),
      expectedPaisa: tk(6650),
    });
    expect(today.json.movements).toHaveLength(2);
    expect(today.json.cashbox.session.openedBy.id).toBe(desk.userId);
  });

  it("reverses an entry instead of editing it, and audits it", async () => {
    const today = await as(desk, "GET", "/cashbox/today");
    const spa = today.json.movements.find((m: { note: string }) => m.note === "Spa");
    const res = await as(desk, "POST", `/cashbox-entries/${spa.id}/reverse`, {
      note: "Wrong desk",
    });
    expect(res.status).toBe(201);
    const again = await as(desk, "POST", `/cashbox-entries/${spa.id}/reverse`, { note: "again" });
    expect(again.status).toBe(409);
    const after = await as(desk, "GET", "/cashbox/today");
    expect(after.json.totals.expectedPaisa).toBe(tk(4150));
    expect(after.json.movements).toHaveLength(3);
  });

  it("hands restaurant cash to the front desk as two linked entries", async () => {
    // The front desk cannot hand over; only a restaurant drawer can.
    expect(
      (await as(desk, "POST", `/cashbox/${frontDesk}/handover`, { amountPaisa: tk(1) })).status,
    ).toBe(422);
    await as(desk, "POST", `/cashbox/${restaurant}/open`, { floatPaisa: tk(1000) });
    await as(desk, "POST", `/cashbox/${restaurant}/entries`, {
      direction: "in",
      category: "restaurant_sales",
      amountPaisa: tk(4000),
    });
    const res = await as(desk, "POST", `/cashbox/${restaurant}/handover`, {
      amountPaisa: tk(3000),
      note: "Evening handover",
    });
    expect(res.status).toBe(201);
    const fd = await as(desk, "GET", "/cashbox/today");
    expect(fd.json.totals.cameFrom).toContainEqual({
      category: "handover_in",
      amountPaisa: tk(3000),
    });
    const rest = fd.json.cashboxes.find((b: { id: string }) => b.id === restaurant);
    expect(rest.session.expectedPaisa).toBe(tk(2000));
    expect(fd.json.cashOnPropertyPaisa).toBe(tk(4150 + 3000 + 2000));
  });

  it("filters movements", async () => {
    const res = await as(desk, "GET", `/cashbox/movements?cashboxId=${frontDesk}&direction=out`);
    expect(res.status).toBe(200);
    expect(res.json.items.every((m: { direction: string }) => m.direction === "out")).toBe(true);
    const handovers = await as(desk, "GET", "/cashbox/movements?category=handover_out");
    expect(handovers.json.total).toBe(1);
  });

  it("needs a manager PIN and a note to close over the limit", async () => {
    const count = { "1000": 6 }; // ৳6,000 counted vs ৳7,150 expected: short ৳1,150
    const refused = await as(desk, "POST", `/cashbox/${frontDesk}/close`, { denominations: count });
    expect(refused.status).toBe(422);
    expect(refused.json.error).toMatchObject({
      code: "approval_required",
      details: { variancePaisa: tk(-1150), needsApproval: true },
    });

    const approvers = await as(desk, "GET", "/cashbox/approvers");
    expect(approvers.json.map((a: { userId: string }) => a.userId)).toEqual(
      expect.arrayContaining([owner.userId, manager.userId]),
    );
    // Front desk cannot set an approval PIN; the manager can.
    expect((await as(desk, "PUT", "/cashbox/approval-pin", { pin: "1234" })).status).toBe(403);
    expect((await as(manager, "PUT", "/cashbox/approval-pin", { pin: "2468" })).status).toBe(200);

    const wrong = await as(desk, "POST", `/cashbox/${frontDesk}/close`, {
      denominations: count,
      note: "Short",
      approval: { approverUserId: manager.userId, pin: "0000" },
    });
    expect(wrong.status).toBe(403);
    expect(wrong.json.error.code).toBe("pin_invalid");

    const noNote = await as(desk, "POST", `/cashbox/${frontDesk}/close`, {
      denominations: count,
      approval: { approverUserId: manager.userId, pin: "2468" },
    });
    expect(noNote.status).toBe(422);

    const closed = await as(desk, "POST", `/cashbox/${frontDesk}/close`, {
      denominations: count,
      note: "Change float mixed with the restaurant's",
      approval: { approverUserId: manager.userId, pin: "2468" },
    });
    expect(closed.status).toBe(200);
    expect(closed.json.session).toMatchObject({
      status: "closed",
      countedPaisa: tk(6000),
      variancePaisa: tk(-1150),
    });
  });

  it("refuses unknown denominations", async () => {
    const res = await as(desk, "POST", `/cashbox/${restaurant}/close`, {
      denominations: { "25": 1 },
    });
    expect(res.status).toBe(422);
  });

  it("lists closed days with the approver", async () => {
    const res = await as(desk, "GET", "/cashbox/closed-days");
    expect(res.status).toBe(200);
    expect(res.json.items[0]).toMatchObject({
      cashboxId: frontDesk,
      expectedPaisa: tk(7150),
      countedPaisa: tk(6000),
      variancePaisa: tk(-1150),
      approvedBy: "Test Owner",
      denominations: { "1000": 6 },
    });
  });

  it("does not let a waiter close or handle cash", async () => {
    const res = await as(waiter, "POST", `/cashbox/${restaurant}/close`, {
      denominations: { "1000": 2 },
    });
    expect(res.status).toBe(403);
  });

  it("closes a balanced restaurant day without approval", async () => {
    const res = await as(desk, "POST", `/cashbox/${restaurant}/close`, {
      denominations: { "1000": 2 },
    });
    expect(res.status).toBe(200);
    expect(res.json.check).toMatchObject({ variancePaisa: 0, needsApproval: false });
  });

  it("keeps another business out", async () => {
    const stranger = await signUp();
    const res = await call(`${base}/cashbox/today`, { cookie: stranger.cookie });
    expect(res.status).toBe(404);
  });
});
