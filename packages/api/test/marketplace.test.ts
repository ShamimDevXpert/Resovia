import { addDays, todayIn } from "@resovia/core/rates";
import { schema, withTenant } from "@resovia/db";
import { beforeAll, describe, expect, it } from "vitest";
import { app, call, signUp, unique, type Session } from "./helpers";

type Member = Session & { email: string };
let owner: Member;
let desk: Member;
let base = "";
let slug = "";
let typeId = "";
let guestToken = "";
let otherToken = "";
let bookingId = "";
let tranId = "";
let stayToken = "";
const D = (n: number) => addDays(todayIn("Asia/Dhaka"), n);

const as = (who: Member, method: string, path: string, body?: unknown) =>
  call(`${base}${path}`, {
    method,
    cookie: who.cookie,
    body,
    headers: { "x-tenant-id": owner.tenantId },
  });
const guest = (
  token: string,
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
) => call(path, { method, body, headers: { authorization: `Bearer ${token}`, ...headers } });

const join = async (role: string): Promise<Member> => {
  const email = `${unique(role)}@example.test`;
  const created = await call("/invites", {
    method: "POST",
    cookie: owner.cookie,
    body: { name: `${role} person`, email, role },
  });
  const token = String(created.json.inviteUrl).split("/").at(-1)!;
  const member = await signUp({ email });
  await call(`/invites/${token}/accept`, { method: "POST", cookie: member.cookie });
  return member;
};

const guestSignUp = async (phone: string) => {
  const r = await call("/guest/signup", {
    method: "POST",
    body: { name: "Rafi Ahmed", phone, password: "password123", locale: "bn" },
    headers: { "x-forwarded-for": `198.51.100.${Math.floor(Math.random() * 200)}` },
  });
  expect(r.status).toBe(201);
  expect(r.json.token).toBeTruthy();
  return String(r.json.token);
};

beforeAll(async () => {
  owner = await signUp({ businessName: `Marketplace Test ${unique()}` });
  base = `/properties/${owner.propertyId}`;
  await withTenant({ tenantId: owner.tenantId }, async (tx) => {
    await tx.update(schema.subscriptions).set({ planCode: "business" });
    await tx.update(schema.properties).set({ city: "Cox's Bazar" });
  });
  desk = await join("front_desk");
  const rt = await as(owner, "POST", "/room-types", {
    code: "SEA",
    name: "Sea View",
    baseRatePaisa: 800_000,
    maxAdults: 2,
    maxOccupancy: 3,
  });
  expect(rt.status).toBe(201);
  typeId = rt.json.id;
  for (const number of ["301", "302"]) {
    expect((await as(owner, "POST", "/rooms", { roomTypeId: typeId, number })).status).toBe(201);
  }
});

describe("listing", () => {
  it("needs a live website, then lists the property", async () => {
    const before = await as(owner, "GET", "/marketplace");
    expect(before.status).toBe(200);
    expect(before.json).toMatchObject({
      websiteLive: false,
      commissionBps: 150,
      planCode: "business",
    });
    const refused = await as(owner, "PUT", "/marketplace", {
      isListed: true,
      area: "Inani",
      depositBps: 2500,
      allowPartial: true,
    });
    expect(refused.status).toBe(409);
    expect(refused.json.error.code).toBe("website_not_live");

    const site = await as(owner, "GET", "/website");
    slug = site.json.site.subdomain;
    expect((await as(owner, "POST", "/website/publish", { live: true })).status).toBe(200);

    // Front desk can look, not list.
    expect((await as(desk, "GET", "/marketplace")).status).toBe(200);
    expect(
      (
        await as(desk, "PUT", "/marketplace", {
          isListed: true,
          area: null,
          depositBps: 2500,
          allowPartial: true,
        })
      ).status,
    ).toBe(403);
    const listed = await as(owner, "PUT", "/marketplace", {
      isListed: true,
      area: "Inani",
      depositBps: 2500,
      allowPartial: true,
    });
    expect(listed.status).toBe(200);
    expect(listed.json.settings).toMatchObject({ isListed: true, area: "Inani", depositBps: 2500 });
  });
});

describe("search and property page", () => {
  it("finds the property by city (English or Bangla) with live prices", async () => {
    const r = await call(
      `/marketplace/search?q=${encodeURIComponent("কক্সবাজার")}&checkIn=${D(4)}&checkOut=${D(6)}&adults=2`,
    );
    expect(r.status).toBe(200);
    const item = r.json.items.find((x: { slug: string }) => x.slug === slug);
    expect(item).toMatchObject({ available: true, stayPrice: 1_600_000, nights: 2, area: "Inani" });
    expect(item.propertyId).toBeUndefined();
    expect(
      r.json.destinations.find((d: { key: string }) => d.key === "coxs-bazar").count,
    ).toBeGreaterThan(0);
    const none = await call("/marketplace/search?q=sylhet");
    expect(none.json.items.find((x: { slug: string }) => x.slug === slug)).toBeUndefined();
  });

  it("shows rooms, availability and payment options", async () => {
    const r = await call(
      `/marketplace/properties/${slug}?checkIn=${D(4)}&checkOut=${D(6)}&adults=2`,
    );
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({
      bookingEnabled: true,
      payment: { allowPartial: true, depositBps: 2500 },
    });
    expect(r.json.availability.rooms[0]).toMatchObject({
      id: typeId,
      available: true,
      subtotal: 1_600_000,
    });
    expect((await call("/marketplace/properties/no-such-place")).status).toBe(404);
  });
});

describe("guest booking", () => {
  it("creates a guest account with a bearer token", async () => {
    guestToken = await guestSignUp(`017${Math.floor(10_000_000 + Math.random() * 89_999_999)}`);
    otherToken = await guestSignUp(`018${Math.floor(10_000_000 + Math.random() * 89_999_999)}`);
    const me = await guest(guestToken, "GET", "/guest/me");
    expect(me.status).toBe(200);
    expect(me.json).toMatchObject({ fullName: "Rafi Ahmed", locale: "bn" });
    expect(me.json.phone).toMatch(/^\+8801/);
    expect((await call("/guest/me")).status).toBe(401);
  });

  it("holds the rooms and starts a partial payment, once per Idempotency-Key", async () => {
    const body = {
      slug,
      checkIn: D(4),
      checkOut: D(6),
      rooms: [{ roomTypeId: typeId, adults: 2, children: 0 }],
      choice: "partial",
      method: "bkash",
    };
    const key = { "idempotency-key": unique("book") };
    const r = await guest(guestToken, "POST", "/guest/bookings", body, key);
    expect(r.status).toBe(201);
    bookingId = r.json.bookingId;
    // ৳16,000 + 10% SC + 15% VAT = ৳20,240; 25% = ৳5,060.
    expect(r.json).toMatchObject({ stayTotal: 2_024_000, dueNow: 506_000 });
    expect(r.json.payment.redirectUrl).toMatch(/^\/stays\/mock-pay\?/);
    tranId = new URL(`http://x${r.json.payment.redirectUrl}`).searchParams.get("tran")!;

    const again = await guest(guestToken, "POST", "/guest/bookings", body, key);
    expect(again.status).toBe(201);
    expect(again.res.headers.get("idempotent-replayed")).toBe("true");
    expect(again.json.bookingId).toBe(bookingId);

    // Staff see a tentative marketplace booking on the list.
    const list = await as(owner, "GET", "/bookings?pageSize=50");
    expect(list.json.items.find((b: { id: string }) => b.id === bookingId)).toMatchObject({
      source: "marketplace",
      status: "tentative",
    });
  });

  it("keeps bookings private to the guest who made them", async () => {
    expect((await guest(otherToken, "GET", `/guest/bookings/${bookingId}`)).status).toBe(404);
    expect((await guest(otherToken, "GET", "/guest/bookings")).json.items).toEqual([]);
    const mine = await guest(guestToken, "GET", "/guest/bookings");
    expect(mine.json.items[0]).toMatchObject({
      bookingId,
      state: "awaiting_payment",
      payable: true,
    });
  });

  it("confirms on payment and records the plan's commission", async () => {
    const done = await call("/marketplace/mock/complete", {
      method: "POST",
      body: { tranId, outcome: "succeeded" },
    });
    expect(done.status).toBe(200);
    const detail = await guest(guestToken, "GET", `/guest/bookings/${bookingId}`);
    expect(detail.json).toMatchObject({
      state: "confirmed",
      paid: 506_000,
      balance: 1_518_000,
      chatOpen: true,
    });
    stayToken = detail.json.stayToken;

    const comm = await as(owner, "GET", "/marketplace/commissions");
    expect(comm.status).toBe(200);
    // 1.5% of ৳16,000 room revenue = ৳240.
    expect(comm.json.items[0]).toMatchObject({
      kind: "accrual",
      rateBps: 150,
      basePaisa: 1_600_000,
      amountPaisa: 24_000,
    });
    expect(comm.json.totals.commission).toBe(24_000);

    // Paying again is refused.
    const pay = await guest(guestToken, "POST", `/guest/bookings/${bookingId}/pay`, {
      method: "any",
    });
    expect(pay.status).toBe(409);
  });

  it("charges 0% on bookings made at reception", async () => {
    const walkIn = await as(owner, "POST", "/bookings", {
      guest: { fullName: "Walk In", phone: "01790000000" },
      source: "walk_in",
      rooms: [{ roomTypeId: typeId, roomId: "auto", checkIn: D(10), checkOut: D(11) }],
    });
    expect(walkIn.status).toBe(201);
    const marketplaceByHand = await as(owner, "POST", "/bookings", {
      guest: { fullName: "Faker", phone: "01790000001" },
      source: "marketplace",
      rooms: [{ roomTypeId: typeId, roomId: "auto", checkIn: D(12), checkOut: D(13) }],
    });
    expect(marketplaceByHand.status).toBe(422);
    const comm = await as(owner, "GET", "/marketplace/commissions");
    expect(comm.json.items).toHaveLength(1);
    expect(comm.json.totals.otherBookings).toBeGreaterThanOrEqual(1);
  });

  it("lets the guest chat with the hotel through the stay link", async () => {
    const sent = await call(`/public/stay/${stayToken}/messages`, {
      method: "POST",
      body: { body: "Can we check in early?" },
      headers: { "x-forwarded-for": "198.51.100.77" },
    });
    expect(sent.status).toBe(201);
    const inbox = await as(owner, "GET", "/chat");
    expect(JSON.stringify(inbox.json)).toContain("Can we check in early?");
  });

  it("sends the guest back to the app after the gateway", async () => {
    const r = await app.request(
      `http://localhost:3000/api/v1/marketplace-gateway/sslcommerz/return/cancel?to=app&b=${bookingId}`,
      {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ tran_id: "MPUNKNOWN000000000000", status: "CANCELLED" }),
      },
    );
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toBe(`resovia-guest://trips/${bookingId}?payment=cancelled`);
  });

  it("hides the cron endpoint without its secret", async () => {
    expect((await call("/cron/marketplace", { method: "POST" })).status).toBe(404);
  });
});
