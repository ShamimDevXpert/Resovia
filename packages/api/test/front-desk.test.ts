import { addDays, todayIn } from "@resovia/core/rates";
import { beforeAll, describe, expect, it } from "vitest";
import { emailOutbox } from "../src/lib/email";
import { smsOutbox } from "../src/lib/sms";
import { call, signUp, unique, type Session } from "./helpers";

let owner: Session & { email: string };
let base: string;
let deluxe = "";
const roomIds: Record<string, string> = {};
const today = () => todayIn("Asia/Dhaka");
const D = (n: number) => addDays(today(), n);
// ৳5,000 night → ৳6,325 with 10% SC and 15% VAT on (net + SC).
const NIGHT = 632_500;

const as = (method: string, path: string, body?: unknown) =>
  call(`${base}${path}`, { method, cookie: owner.cookie, body });

async function joinAs(role: string) {
  const email = `${unique(role)}@example.test`;
  const created = await call("/invites", {
    method: "POST",
    cookie: owner.cookie,
    body: { email, role },
  });
  const token = String(created.json.inviteUrl).split("/").at(-1)!;
  const member = await signUp({ email });
  await call(`/invites/${token}/accept`, { method: "POST", cookie: member.cookie });
  return (method: string, path: string, body?: unknown) =>
    call(`${base}${path}`, {
      method,
      cookie: member.cookie,
      body,
      headers: { "x-tenant-id": owner.tenantId },
    });
}

const book = async (roomNumber: string, guest = "Sadia Rahman") => {
  const res = await as("POST", "/bookings", {
    guest: { fullName: guest, phone: "+8801911000000", email: "sadia@example.test" },
    source: "phone",
    rooms: [{ roomTypeId: deluxe, roomId: roomIds[roomNumber], checkIn: today(), checkOut: D(1) }],
  });
  expect(res.status).toBe(201);
  return res.json as { id: string; version: number };
};

const checkIn = (b: { id: string; version: number }, extra: Record<string, unknown> = {}) =>
  as("POST", `/bookings/${b.id}/check-in`, {
    expectedVersion: b.version,
    idDocument: { kind: "passport", number: "EF1234567" },
    earlyFee: { apply: false },
    ...extra,
  });

beforeAll(async () => {
  owner = await signUp({ businessName: "Front Desk Test Hotel" });
  base = `/properties/${owner.propertyId}`;
  const type = await as("POST", "/room-types", {
    code: "DLX",
    name: "Deluxe",
    baseRatePaisa: 500_000,
  });
  deluxe = type.json.id;
  for (const number of ["101", "102", "103", "104"]) {
    const room = await as("POST", "/rooms", { roomTypeId: deluxe, number, floor: 1 });
    roomIds[number] = room.json.id;
  }
});

describe("front desk API", () => {
  it("the generic status route points to check-in", async () => {
    const b = await book("101");
    const res = await as("POST", `/bookings/${b.id}/status`, {
      status: "checked_in",
      expectedVersion: b.version,
    });
    expect(res.status).toBe(422);
    expect(res.json.error.code).toBe("use_front_desk");
  });

  it("checks in with a payment, then refuses cash while the cashbox is closed", async () => {
    const list = await as("GET", "/bookings?q=sadia");
    const b = list.json.items[0] as { id: string; version: number };
    const detail = await as("GET", `/bookings/${b.id}`);
    const cash = await checkIn(
      { id: b.id, version: detail.json.version },
      { payment: { method: "cash", amount: 100_000 } },
    );
    expect(cash.status).toBe(409);
    expect(cash.json.error.code).toBe("cashbox_closed");

    const done = await checkIn(
      { id: b.id, version: detail.json.version },
      { payment: { method: "bkash", amount: 100_000, reference: "8K2LQ" } },
    );
    expect(done.status).toBe(200);
    expect(done.json.totals).toMatchObject({
      total: NIGHT,
      paid: 100_000,
      balance: NIGHT - 100_000,
    });

    const folio = await as("GET", `/bookings/${b.id}/folio`);
    expect(folio.json).toMatchObject({
      status: "open",
      cashboxOpen: false,
      canOverride: true,
      canRefund: true,
      totals: { roomBill: NIGHT, extras: 0 },
      payments: [{ method: "bkash", receiptNo: expect.stringMatching(/^RC-\d{6}$/) }],
    });
    const timeline = (await as("GET", `/bookings/${b.id}`)).json.timeline as { action: string }[];
    expect(timeline.map((t) => t.action)).toContain("booking.checked_in");
  });

  it("front desk cannot override a dirty room or refund; a manager can", async () => {
    const desk = await joinAs("front_desk");
    const manager = await joinAs("manager");
    const b = await book("102", "Imran Hossain");
    const dirty = await as("POST", "/rooms/bulk-status", {
      roomIds: [roomIds["102"]],
      status: "vacant_dirty",
    });
    expect(dirty.status).toBe(200);
    const body = {
      expectedVersion: b.version,
      idDocument: { kind: "nid", number: "1987654321" },
    };
    const refused = await desk("POST", `/bookings/${b.id}/check-in`, body);
    expect([403, 409]).toContain(refused.status);
    const forbidden = await desk("POST", `/bookings/${b.id}/check-in`, {
      ...body,
      managerOverride: true,
    });
    expect(forbidden.status).toBe(403);
    const ok = await manager("POST", `/bookings/${b.id}/check-in`, {
      ...body,
      managerOverride: true,
      earlyFee: { apply: false },
    });
    expect(ok.status).toBe(200);

    const pay = await desk("POST", `/bookings/${b.id}/folio/payments`, {
      method: "card",
      amount: 50_000,
    });
    expect(pay.status).toBe(201);
    const deskRefund = await desk("POST", `/payments/${pay.json.id}/refund`, {
      reason: "Wrong card",
    });
    expect(deskRefund.status).toBe(403);
    const refund = await manager("POST", `/payments/${pay.json.id}/refund`, {
      amount: 20_000,
      reason: "Wrong card",
    });
    expect(refund.status).toBe(201);
    expect(refund.json.amount).toBe(-20_000);
  });

  it("extras, reversal, bill to company, check-out with invoice and SMS/email receipt stubs", async () => {
    const b = await book("103", "Tahmina Akter");
    const inn = await checkIn(b);
    expect(inn.status).toBe(200);
    const extra = await as("POST", `/bookings/${b.id}/folio/charges`, {
      kind: "extra",
      description: "Laundry",
      amount: 30_000,
    });
    expect(extra.json.total).toBe(37_950);
    const rev = await as("POST", `/bookings/${b.id}/folio/lines/${extra.json.id}/reverse`, {
      reason: "Not used",
    });
    expect(rev.json.total).toBe(-37_950);

    const blocked = await as("POST", `/bookings/${b.id}/check-out`, {
      expectedVersion: inn.json.version + 2,
    });
    expect(blocked.status).toBe(409);
    expect(blocked.json.error).toMatchObject({ code: "balance_due", details: { amount: NIGHT } });

    const before = smsOutbox().length;
    const out = await as("POST", `/bookings/${b.id}/check-out`, {
      expectedVersion: inn.json.version + 2,
      billToCompany: { name: "Padma Logistics", taxId: "BIN 000123" },
      sendReceipt: { sms: true, email: true },
    });
    expect(out.status).toBe(200);
    expect(out.json).toMatchObject({
      folioStatus: "billed_to_company",
      receivable: NIGHT,
      invoiceNumber: expect.stringMatching(/^INV-\d{6}$/),
      sent: { sms: true, email: true },
    });
    expect(smsOutbox().length).toBe(before + 1);
    expect(emailOutbox().at(-1)?.subject).toContain(out.json.invoiceNumber);

    // Check-out leaves room 103 dirty with a checkout cleaning task waiting.
    const hk = await as("GET", "/housekeeping/tasks?q=103");
    expect(hk.json.tasks).toEqual([
      expect.objectContaining({
        roomNumber: "103",
        type: "checkout",
        status: "pending",
        source: "checkout",
      }),
    ]);

    const invoice = await as("GET", `/bookings/${b.id}/invoice`);
    expect(invoice.json).toMatchObject({
      issued: true,
      number: out.json.invoiceNumber,
      view: {
        company: { name: "Padma Logistics" },
        totals: { subtotal: 500_000, serviceCharge: 50_000, vat: 82_500, total: NIGHT },
      },
    });
    // The reversed laundry pair drops out of the invoice.
    expect(invoice.json.view.lines.map((l: { kind: string }) => l.kind)).toEqual(["room"]);
  });

  it("payments page: list with filters, due list, receipts, cashbox stub", async () => {
    const opened = await as("POST", "/payments/cashbox/open", { floatPaisa: 500_000 });
    expect(opened.json.open).toBe(true);
    const status = await as("GET", "/payments/cashbox");
    expect(status.json.open).toBe(true);
    const b = await book("104", "Rakib Hasan");
    const inn = await checkIn(b, { payment: { method: "cash", amount: 200_000 } });
    expect(inn.status).toBe(200);

    const all = await as("GET", "/payments/list");
    expect(all.status).toBe(200);
    expect(all.json.total).toBeGreaterThanOrEqual(4);
    const cash = await as("GET", "/payments/list?method=cash");
    expect(cash.json.rows.every((r: { method: string }) => r.method === "cash")).toBe(true);
    const refunds = await as("GET", "/payments/list?kind=refund");
    expect(refunds.json.rows).toHaveLength(1);
    const byName = await as("GET", "/payments/list?q=rakib");
    expect(byName.json.rows[0]).toMatchObject({ guestName: "Rakib Hasan", amount: 200_000 });

    const receipt = await as("GET", `/payments/${byName.json.rows[0].id}/receipt`);
    expect(receipt.json).toMatchObject({
      refund: false,
      method: "cash",
      balanceAfter: NIGHT - 200_000,
    });

    const due = await as("GET", "/payments/due");
    expect(due.json.rows.map((r: { guestName: string }) => r.guestName)).toEqual(
      expect.arrayContaining(["Rakib Hasan", "Tahmina Akter"]),
    );
  });

  it("housekeeping cannot read payments", async () => {
    const hk = await joinAs("housekeeping");
    const res = await hk("GET", "/payments/list");
    expect(res.status).toBe(403);
  });
});
