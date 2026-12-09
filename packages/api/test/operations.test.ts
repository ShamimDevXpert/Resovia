import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setObjectStorage } from "../src";
import { call, signUp, unique, type Session } from "./helpers";

type Member = Session & { email: string };
const objects = new Map<string, { size: number; contentType: string }>();
let owner: Member;
let frontDesk: Member;
let cook: Member;
let accountant: Member;
let base = "";

const as = (who: Member, method: string, path: string, body?: unknown, key?: string) =>
  call(`${base}${path}`, {
    method,
    cookie: who.cookie,
    body,
    headers: { "x-tenant-id": owner.tenantId, ...(key ? { "idempotency-key": key } : {}) },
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
  return { ...member, tenantId: owner.tenantId, propertyId: owner.propertyId };
};

beforeAll(async () => {
  setObjectStorage({
    presignPut: async (key) => `https://storage.test/${key}?put`,
    presignGet: async (key) => `https://storage.test/${key}?get`,
    head: async (key) => objects.get(key) ?? null,
  });
  owner = await signUp({ businessName: "Operations Hotel" });
  base = `/properties/${owner.propertyId}`;
  const typed = await call(`${base}/onboarding`, {
    method: "PATCH",
    cookie: owner.cookie,
    body: { step: "type", type: "hotel" },
  });
  expect(typed.json.suggestedPlan).toBe("business");
  frontDesk = await join("front_desk");
  cook = await join("kitchen");
  accountant = await join("accountant");
});

afterAll(() => setObjectStorage(null));

describe("plan and permissions", () => {
  it("locks the modules out of Starter and needs a session", async () => {
    expect((await call(`${base}/inventory/items`)).status).toBe(401);
    const starter = await signUp({ businessName: "Tiny Guesthouse" });
    for (const path of [
      "/inventory/items",
      "/expenses",
      "/services/items",
      "/meals/plans",
      "/finance/pnl",
    ]) {
      const res = await call(`/properties/${starter.propertyId}${path}`, {
        cookie: starter.cookie,
      });
      expect(res.status, path).toBe(402);
    }
  });

  it("lets each role do its own part only", async () => {
    expect((await as(cook, "GET", "/meals/count")).status).toBe(200);
    expect((await as(cook, "GET", "/inventory/items")).status).toBe(200);
    expect((await as(cook, "POST", "/inventory/items", { name: "Salt", unit: "kg" })).status).toBe(
      403,
    );
    expect((await as(frontDesk, "GET", "/expenses")).status).toBe(403);
    expect((await as(frontDesk, "GET", "/services/desk")).status).toBe(200);
    expect((await as(frontDesk, "POST", "/meals/plans", { code: "X", name: "X" })).status).toBe(
      403,
    );
    expect((await as(accountant, "GET", "/finance/pnl")).status).toBe(200);
    expect((await as(accountant, "GET", "/expense-categories")).status).toBe(200);
  });
});

describe("inventory", () => {
  it("adds an item, issues it and shows the move", async () => {
    const supplier = await as(owner, "POST", "/inventory/suppliers", { name: "Fresh Farm Ltd" });
    expect(supplier.status).toBe(201);
    const item = await as(owner, "POST", "/inventory/items", {
      name: "Cooking oil",
      unit: "litre",
      reorderLevelMilli: 10_000,
      openingMilli: 20_000,
      openingUnitCostPaisa: 19_000,
    });
    expect(item.status).toBe(201);
    expect(item.json).toMatchObject({ onHandMilli: 20_000, level: "ok" });
    const issued = await as(owner, "POST", "/inventory/issues", {
      department: "kitchen",
      lines: [{ itemId: item.json.id, quantityMilli: 12_000 }],
    });
    expect(issued.status).toBe(201);
    expect(issued.json.valuePaisa).toBe(228_000);
    const tooMuch = await as(owner, "POST", "/inventory/issues", {
      department: "kitchen",
      lines: [{ itemId: item.json.id, quantityMilli: 9_000 }],
    });
    expect(tooMuch.status).toBe(409);
    expect(tooMuch.json.error.code).toBe("insufficient_stock");
    const list = await as(owner, "GET", "/inventory/items?show=low");
    expect(list.json.items.map((i: { name: string }) => i.name)).toEqual(["Cooking oil"]);
    const dash = await as(owner, "GET", "/dashboard");
    expect(dash.json.priorities.some((p: { kind: string }) => p.kind === "low_stock")).toBe(true);

    const po = await as(owner, "POST", "/inventory/purchase-orders", {
      supplierId: supplier.json.id,
      place: true,
      lines: [{ itemId: item.json.id, quantityMilli: 15_000, unitCostPaisa: 20_000 }],
    });
    expect(po.status).toBe(201);
    expect(po.json).toMatchObject({ status: "ordered", totalPaisa: 300_000 });
    const received = await as(owner, "POST", `/inventory/purchase-orders/${po.json.id}/receive`, {
      lines: [{ lineId: po.json.lines[0].id, quantityMilli: 15_000 }],
    });
    expect(received.json).toMatchObject({
      status: "received",
      receivedValuePaisa: 300_000,
      duePaisa: 300_000,
    });
  });
});

describe("expenses", () => {
  it("records a bank expense with a receipt, replays on the same key, and shows in the P&L", async () => {
    const cats = await as(accountant, "GET", "/expense-categories");
    const utilities = cats.json.find((c: { code: string }) => c.code === "utilities");
    const upload = await as(accountant, "POST", "/expense-receipts/upload-url", {
      contentType: "image/jpeg",
      sizeBytes: 50_000,
    });
    expect(upload.status).toBe(200);
    expect(upload.json.key).toMatch(
      new RegExp(`^tenants/${owner.tenantId}/properties/${owner.propertyId}/receipts/`),
    );
    objects.set(upload.json.key, { size: 50_000, contentType: "image/jpeg" });
    const key = crypto.randomUUID();
    const body = {
      categoryId: utilities.id,
      description: "DESCO electricity bill",
      amountPaisa: 1_250_000,
      paidFrom: "bank",
      reference: "Cheque 004512",
      receipt: { key: upload.json.key, contentType: "image/jpeg" },
    };
    const first = await as(accountant, "POST", "/expenses", body, key);
    expect(first.status).toBe(201);
    expect(first.json).toMatchObject({ code: "EX-0001", hasReceipt: true });
    const again = await as(accountant, "POST", "/expenses", body, key);
    expect(again.json.id).toBe(first.json.id);
    const view = await as(accountant, "GET", `/expenses/${first.json.id}/receipt`);
    expect(view.json.url).toContain("?get");
    const cash = await as(accountant, "POST", "/expenses", {
      ...body,
      paidFrom: "cashbox",
      receipt: null,
    });
    expect(cash.status).toBe(409);
    expect(cash.json.error.code).toBe("cashbox_not_open");

    const pnl = await as(accountant, "GET", "/finance/pnl");
    expect(pnl.status).toBe(200);
    expect(pnl.json.expenseTotal.total).toBe(1_250_000);
    const csv = await call(`${base}/finance/pnl/csv?lang=en`, {
      cookie: accountant.cookie,
      headers: { "x-tenant-id": owner.tenantId },
    });
    expect(csv.res.headers.get("content-type")).toContain("text/csv");
    expect(String(csv.json)).toContain("Electricity, gas & water");
  });
});

describe("services and meals", () => {
  it("keeps a price list and refuses cash sales with the drawer closed", async () => {
    const svc = await as(owner, "POST", "/services/items", {
      kind: "transport",
      name: "Airport drop",
      unit: "trip",
      pricePaisa: 200_000,
      serviceCharge: false,
    });
    expect(svc.status).toBe(201);
    const sale = await as(frontDesk, "POST", "/services/orders", {
      serviceId: svc.json.id,
      quantity: 1,
      settleMethod: "cash",
    });
    expect(sale.status).toBe(409);
    expect(sale.json.error.code).toBe("cashbox_not_open");
    const folio = await as(frontDesk, "POST", "/services/orders", {
      serviceId: svc.json.id,
      quantity: 1,
      settleMethod: "folio",
    });
    expect(folio.status).toBe(422);
  });

  it("lists the default meal plans and lets a manager price them", async () => {
    const plans = await as(owner, "GET", "/meals/plans");
    expect(plans.json.map((p: { code: string }) => p.code)).toEqual(["EP", "CP", "MAP", "AP"]);
    const cp = plans.json[1];
    const priced = await as(owner, "PATCH", `/meals/plans/${cp.id}`, { priceAdultPaisa: 60_000 });
    expect(priced.json).toMatchObject({ priceAdultPaisa: 60_000, included: false });
    const count = await as(cook, "GET", "/meals/count?days=3");
    expect(count.json.forecast).toHaveLength(3);
  });
});
