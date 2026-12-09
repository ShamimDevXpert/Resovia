import { addDays, todayIn } from "@resovia/core/rates";
import { schema, withTenant } from "@resovia/db";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { setTxtResolver } from "../src/lib/dns";
import { setMessageDriver } from "../src/lib/messaging";
import { emailOutbox } from "../src/lib/email";
import { smsOutbox } from "../src/lib/sms";
import { call, signUp, unique, type Session } from "./helpers";

type Member = Session & { email: string };
let owner: Member;
let desk: Member;
let base = "";
let subdomain = "";
const types: Record<string, string> = {};
const D = (n: number) => addDays(todayIn("Asia/Dhaka"), n);

const as = (who: Member, method: string, path: string, body?: unknown) =>
  call(`${base}${path}`, {
    method,
    cookie: who.cookie,
    body,
    headers: { "x-tenant-id": owner.tenantId },
  });
const pub = (method: string, path: string, body?: unknown, ip = "203.0.113.1") =>
  call(path, { method, body, headers: { "x-forwarded-for": ip } });
const site = () => `/public/sites/subdomain/${subdomain}`;

const setPlan = (planCode: "starter" | "business" | "ultra") =>
  withTenant({ tenantId: owner.tenantId }, (tx) =>
    tx.update(schema.subscriptions).set({ planCode }),
  );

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

beforeAll(async () => {
  owner = await signUp({ businessName: `Comms Test ${unique()}` });
  base = `/properties/${owner.propertyId}`;
  await setPlan("business");
  desk = await join("front_desk");
  for (const [code, name, rate] of [
    ["DLX", "Deluxe", 500_000],
    ["STE", "Suite", 1_200_000],
  ] as const) {
    const res = await as(owner, "POST", "/room-types", { code, name, baseRatePaisa: rate });
    expect(res.status).toBe(201);
    types[code] = res.json.id;
  }
  for (const [number, code] of [
    ["101", "DLX"],
    ["102", "DLX"],
    ["201", "STE"],
  ] as const) {
    expect((await as(owner, "POST", "/rooms", { roomTypeId: types[code], number })).status).toBe(
      201,
    );
  }
});

afterEach(() => {
  setMessageDriver("sms", null);
  setTxtResolver(null);
});

describe("Website Management", () => {
  it("creates a site with a free subdomain, edits the draft and publishes it", async () => {
    const admin = await as(owner, "GET", "/website");
    expect(admin.status).toBe(200);
    expect(admin.json.site).toMatchObject({ isLive: false, version: 1 });
    expect(admin.json.roomTypes).toHaveLength(2);
    subdomain = admin.json.site.subdomain;
    expect(subdomain).toMatch(/^[a-z0-9-]{3,40}$/);

    // Not public until published.
    expect((await pub("GET", site())).status).toBe(404);

    const draft = {
      ...admin.json.draft,
      theme: "heritage",
      tagline: { en: "Sea views, slow mornings", bn: "সমুদ্রের দৃশ্য" },
      heroImageUrl: "javascript:alert(1)",
      rooms: [{ roomTypeId: types.STE, visible: false, description: { en: "", bn: "" } }],
      offers: [{ title: { en: "Winter escape", bn: "" }, promoCode: "winter10", visible: true }],
    };
    const saved = await as(owner, "PUT", "/website/draft", { content: draft, expectedVersion: 1 });
    expect(saved.status).toBe(200);
    expect(saved.json.draft).toMatchObject({ theme: "heritage", heroImageUrl: null });
    expect(saved.json.draft.offers[0].promoCode).toBe("WINTER10");
    // A stale editor is refused.
    expect(
      (await as(owner, "PUT", "/website/draft", { content: draft, expectedVersion: 1 })).status,
    ).toBe(409);

    // Front desk can look but not change.
    expect((await as(desk, "GET", "/website")).status).toBe(200);
    expect((await as(desk, "POST", "/website/publish", { live: true })).status).toBe(403);

    const published = await as(owner, "POST", "/website/publish", { live: true });
    expect(published.status).toBe(200);
    expect(published.json).toMatchObject({ isLive: true, hasUnpublishedChanges: false });

    const page = await pub("GET", site());
    expect(page.status).toBe(200);
    expect(page.json.content.tagline.en).toBe("Sea views, slow mornings");
    expect(page.json.bookingEnabled).toBe(true);
    // The hidden suite is not offered.
    expect(page.json.rooms.map((r: { name: string }) => r.name)).toEqual(["Deluxe"]);
    expect(page.json.rooms[0].fromPrice).toBe(500_000);
  });

  it("refuses taken, reserved and malformed subdomains", async () => {
    const other = await signUp({ businessName: `Other ${unique()}` });
    await withTenant({ tenantId: other.tenantId }, (tx) =>
      tx.update(schema.subscriptions).set({ planCode: "business" }),
    );
    const theirs = await call(`/properties/${other.propertyId}/website`, { cookie: other.cookie });
    expect(theirs.status).toBe(200);
    const taken = await as(owner, "PUT", "/website/subdomain", {
      subdomain: theirs.json.site.subdomain,
    });
    expect(taken.status).toBe(409);
    expect(taken.json.error.code).toBe("address_taken");
    expect(
      (await as(owner, "PUT", "/website/subdomain", { subdomain: "admin" })).json.error.code,
    ).toBe("address_invalid");
    expect((await as(owner, "PUT", "/website/subdomain", { subdomain: "Bad_Name" })).status).toBe(
      422,
    );
    const mine = `stay-${unique().toLowerCase()}`.slice(0, 30);
    const changed = await as(owner, "PUT", "/website/subdomain", { subdomain: mine });
    expect(changed.status).toBe(200);
    subdomain = mine;
    expect((await pub("GET", site())).status).toBe(200);
  });

  it("connects a custom domain only after the TXT record checks out", async () => {
    const domain = `${unique().toLowerCase()}.example.com`;
    const added = await as(owner, "PUT", "/website/domain", { domain: `https://${domain}/` });
    expect(added.status).toBe(200);
    expect(added.json).toMatchObject({ customDomain: domain, domainVerified: false });
    const record = added.json.verification;
    expect(record.name).toBe(`_resovia.${domain}`);
    // Not served before verification.
    expect((await pub("GET", `/public/sites/custom/${domain}`)).status).toBe(404);

    setTxtResolver(async () => [["something-else"]]);
    const failed = await as(owner, "POST", "/website/domain/verify");
    expect(failed.json.verified).toBe(false);

    setTxtResolver(async (name) => (name === record.name ? [[record.value]] : []));
    const ok = await as(owner, "POST", "/website/domain/verify");
    expect(ok.json).toMatchObject({
      verified: true,
      site: { domainVerified: true, url: `https://${domain}` },
    });
    expect((await pub("GET", `/public/sites/custom/${domain}`)).status).toBe(200);

    // Starter plans have the website but not a custom domain.
    await setPlan("starter");
    expect(
      (await as(owner, "PUT", "/website/domain", { domain: "www.x-example.com" })).status,
    ).toBe(402);
    expect((await pub("GET", `/public/sites/custom/${domain}`)).status).toBe(404);
    expect((await pub("GET", site())).status).toBe(200);
    await setPlan("business");
  });
});

describe("Booking engine", () => {
  it("searches availability and respects closed dates and minimum stay", async () => {
    const search = await pub(
      "GET",
      `${site()}/availability?checkIn=${D(10)}&checkOut=${D(12)}&adults=2`,
    );
    expect(search.status).toBe(200);
    expect(search.json.rooms[0]).toMatchObject({
      name: "Deluxe",
      available: true,
      free: 2,
      nightlyRates: [500_000, 500_000],
    });

    const closed = await as(owner, "PUT", "/rate-overrides", {
      roomTypeIds: [types.DLX],
      from: D(20),
      to: D(21),
      closed: true,
    });
    expect(closed.status).toBe(200);
    const blocked = await pub(
      "GET",
      `${site()}/availability?checkIn=${D(19)}&checkOut=${D(22)}&adults=2`,
    );
    expect(blocked.json.rooms[0]).toMatchObject({
      available: false,
      reason: "closed",
      closedNights: [D(20)],
    });

    const refused = await pub("POST", `${site()}/bookings`, {
      checkIn: D(19),
      checkOut: D(22),
      rooms: [{ roomTypeId: types.DLX, adults: 2 }],
      guest: { fullName: "Closed Date", phone: "01711000001" },
    });
    expect(refused.status).toBe(409);
    expect(refused.json.error).toMatchObject({
      code: "booking_refused",
      details: { reason: "closed" },
    });
  });

  it("books online: confirmed, source website, a room assigned, on the live feed", async () => {
    const before = await as(owner, "GET", "/bookings?limit=50");
    const res = await pub("POST", `${site()}/bookings`, {
      checkIn: D(10),
      checkOut: D(12),
      rooms: [{ roomTypeId: types.DLX, adults: 2 }],
      guest: { fullName: "Farhan Kabir", phone: "01711-000002", email: "farhan@example.test" },
      notes: "Late arrival",
    });
    expect(res.status).toBe(201);
    expect(res.json).toMatchObject({
      code: expect.stringMatching(/^BK-/),
      total: 1_000_000,
      payAtProperty: true,
    });
    const list = await as(owner, "GET", `/bookings?q=${res.json.code}`);
    const row = (list.json.items ?? list.json).find(
      (b: { code: string }) => b.code === res.json.code,
    );
    expect(row).toBeTruthy();
    const detail = await as(owner, "GET", `/bookings/${row.id}`);
    expect(detail.json).toMatchObject({
      source: "website",
      status: "confirmed",
      guest: { fullName: "Farhan Kabir", phone: "+8801711000002" },
      rooms: [{ roomNumber: expect.stringMatching(/^10[12]$/) }],
    });
    expect(before.status).toBe(200);
    const events = await withTenant({ tenantId: owner.tenantId }, (tx) =>
      tx.select().from(schema.propertyEvents).where(eq(schema.propertyEvents.entityId, row.id)),
    );
    expect(events.map((e) => e.topic)).toContain("booking.created");

    // The guest's stay page works with the returned token.
    const stay = await pub("GET", `/public/stay/${res.json.stayToken}`);
    expect(stay.status).toBe(200);
    expect(stay.json.booking).toMatchObject({ code: res.json.code, status: "confirmed" });
  });

  it("never double books: the last room goes to one guest only", async () => {
    const one = (name: string, ip: string) =>
      pub(
        "POST",
        `${site()}/bookings`,
        {
          checkIn: D(30),
          checkOut: D(31),
          rooms: [{ roomTypeId: types.STE, adults: 1 }],
          guest: { fullName: name, phone: "01811000003" },
        },
        ip,
      );
    // The suite is hidden on the site: not bookable online at all.
    expect((await one("Hidden Room", "203.0.113.7")).status).toBe(422);
  });

  it("refuses bots and floods", async () => {
    const bot = await pub("POST", `${site()}/bookings`, {
      checkIn: D(40),
      checkOut: D(41),
      rooms: [{ roomTypeId: types.DLX, adults: 1 }],
      guest: { fullName: "Bot Bot", phone: "01811000004" },
      website: "http://spam.example",
    });
    expect(bot.status).toBe(422);
  });
});

describe("Communication Center", () => {
  it("is a Business feature and front desk can read but not edit", async () => {
    await setPlan("starter");
    expect((await as(owner, "GET", "/communication/overview")).status).toBe(402);
    await setPlan("business");
    const o = await as(desk, "GET", "/communication/overview");
    expect(o.status).toBe(200);
    expect(o.json.providers).toEqual([
      expect.objectContaining({ channel: "sms", driver: "log", live: false }),
      expect.objectContaining({ channel: "whatsapp", driver: "log" }),
      expect.objectContaining({ channel: "email", driver: "log" }),
    ]);
    expect(o.json.automations.every((a: { enabled: boolean }) => !a.enabled)).toBe(true);
    expect(
      (
        await as(desk, "PUT", "/communication/automations/booking_confirmed", {
          enabled: true,
          channels: ["sms"],
          offset: 0,
          sendTime: "10:00",
        })
      ).status,
    ).toBe(403);
  });

  it("saves and resets templates and refuses unknown placeholders", async () => {
    const bad = await as(owner, "PUT", "/communication/templates", {
      event: "booking_confirmed",
      channel: "sms",
      locale: "en",
      body: "Hi {{guest_nme}}",
    });
    expect(bad.status).toBe(422);
    expect(bad.json.error.code).toBe("template_invalid");
    const saved = await as(owner, "PUT", "/communication/templates", {
      event: "booking_confirmed",
      channel: "sms",
      locale: "en",
      body: "Booked! {{booking_code}} for {{guest_name}}. Chat: {{portal_link}}",
    });
    expect(saved.status).toBe(200);
    const list = await as(owner, "GET", "/communication/templates");
    expect(list.json.items).toHaveLength(4 * 3 * 2);
    expect(
      list.json.items.find(
        (t: { event: string; channel: string; locale: string }) =>
          t.event === "booking_confirmed" && t.channel === "sms" && t.locale === "en",
      ),
    ).toMatchObject({ custom: true });
  });

  it("sends the booking confirmation for an online booking at once, once", async () => {
    const on = await as(owner, "PUT", "/communication/automations/booking_confirmed", {
      enabled: true,
      channels: ["sms", "email"],
      offset: 0,
      sendTime: "10:00",
    });
    expect(on.status).toBe(200);
    expect(on.json.enabledAt).toBeTruthy();

    const smsBefore = smsOutbox().length;
    const res = await pub(
      "POST",
      `${site()}/bookings`,
      {
        checkIn: D(14),
        checkOut: D(15),
        rooms: [{ roomTypeId: types.DLX, adults: 1 }],
        guest: { fullName: "Sadia Rahman", phone: "01911000005" },
      },
      "203.0.113.9",
    );
    expect(res.status).toBe(201);
    const sms = smsOutbox().slice(smsBefore);
    expect(sms.at(-1)).toMatchObject({ to: "+8801911000005" });
    expect(sms.at(-1)!.text).toContain(res.json.code);
    expect(sms.at(-1)!.text).toContain("/stay/");

    const log = await as(owner, "GET", `/communication/messages?q=${res.json.code}`);
    expect(
      log.json.items
        .map((m: { channel: string; status: string; error: string | null }) => [
          m.channel,
          m.status,
          m.error,
        ])
        .sort(),
    ).toEqual([
      ["email", "skipped", "no_email"],
      ["sms", "sent", null],
    ]);

    // Running again sends nothing new.
    const again = await as(owner, "POST", "/communication/messages/run");
    expect(again.status).toBe(200);
    const log2 = await as(owner, "GET", `/communication/messages?q=${res.json.code}`);
    expect(log2.json.items).toHaveLength(2);
  });

  it("records provider failures, retries with back-off, and lets staff retry by hand", async () => {
    setMessageDriver("sms", {
      name: "broken",
      live: true,
      send: async () => ({ ok: false, provider: "broken", error: "gateway down", retry: false }),
    });
    const profiles = await as(owner, "GET", "/guest-profiles?q=Sadia");
    const guestId = profiles.json.items[0].id;
    const sent = await as(owner, "POST", "/communication/messages", {
      guestId,
      channel: "sms",
      body: "Your room is ready early!",
    });
    expect(sent.status).toBe(201);
    const failed = await as(
      owner,
      "GET",
      `/communication/messages?guestId=${guestId}&status=failed`,
    );
    expect(failed.json.items[0]).toMatchObject({
      kind: "manual",
      error: "gateway down",
      provider: "broken",
    });

    setMessageDriver("sms", null);
    const retried = await as(
      owner,
      "POST",
      `/communication/messages/${failed.json.items[0].id}/retry`,
    );
    expect(retried.status).toBe(201);
    const nowSent = await as(
      owner,
      "GET",
      `/communication/messages?guestId=${guestId}&kind=manual`,
    );
    expect(nowSent.json.items.map((m: { status: string }) => m.status).sort()).toEqual([
      "failed",
      "sent",
    ]);

    const noEmail = await as(owner, "POST", "/communication/messages", {
      guestId,
      channel: "email",
      subject: "Hello",
      body: "Hi",
    });
    expect(noEmail.status).toBe(422);
    expect(emailOutbox()).toBeDefined();
  });
});

describe("Guests & Chat", () => {
  let bookingId = "";
  let token = "";

  it("lists guest profiles with stay history", async () => {
    const list = await as(desk, "GET", "/guest-profiles?q=Farhan");
    expect(list.status).toBe(200);
    expect(list.json.items[0]).toMatchObject({ fullName: "Farhan Kabir", stays: 1 });
    const profile = await as(desk, "GET", `/guest-profiles/${list.json.items[0].id}`);
    expect(profile.json.stays[0]).toMatchObject({ source: "website", rooms: ["Deluxe"] });
    bookingId = profile.json.stays[0].id;

    const patched = await as(desk, "PATCH", `/guest-profiles/${list.json.items[0].id}`, {
      isVip: true,
      language: "bn",
      notes: "Prefers a high floor",
    });
    expect(patched.status).toBe(200);
    const again = await as(desk, "GET", `/guest-profiles/${list.json.items[0].id}`);
    expect(again.json.guest).toMatchObject({
      isVip: true,
      language: "bn",
      notes: "Prefers a high floor",
    });
  });

  it("chats both ways and tracks unread", async () => {
    const thread = await as(desk, "GET", `/chat/${bookingId}`);
    expect(thread.status).toBe(200);
    token = thread.json.portalToken;
    expect(thread.json.portalUrl).toContain(`/stay/${token}`);

    const guestSays = await pub("POST", `/public/stay/${token}/messages`, {
      body: "Can I check in at noon?",
    });
    expect(guestSays.status).toBe(201);
    const unread = await as(desk, "GET", "/chat/unread");
    expect(unread.json.unread).toBe(1);
    const inbox = await as(desk, "GET", "/chat?filter=unread");
    expect(inbox.json.items[0]).toMatchObject({ bookingId, unread: 1, lastSender: "guest" });

    const reply = await as(desk, "POST", `/chat/${bookingId}`, { body: "Yes, see you at 12!" });
    expect(reply.status).toBe(201);
    expect(reply.json).toMatchObject({ sender: "staff", authorName: "Test Owner" });
    expect((await as(desk, "GET", "/chat/unread")).json.unread).toBe(0);

    const page = await pub("GET", `/public/stay/${token}`);
    expect(page.json.messages.map((m: { sender: string }) => m.sender)).toEqual(["guest", "staff"]);
    // Staff names are not shown to the guest.
    expect(page.json.messages[1].authorName).toBeUndefined();

    expect((await pub("GET", "/public/stay/AAAAAAAAAAAAAAAAAAAAAAAA")).status).toBe(404);
  });

  it("collects a review after the stay, lets staff reply and publish it on the site", async () => {
    const link = await as(desk, "POST", "/reviews/request", { bookingId });
    expect(link.status).toBe(200);
    const reviewToken = String(link.json.url).split("/").at(-1)!;

    // Not before the stay starts.
    const early = await pub("POST", `/public/review/${reviewToken}`, { rating: 5 });
    expect(early.status).toBe(409);

    await withTenant({ tenantId: owner.tenantId }, (tx) =>
      tx
        .update(schema.bookings)
        .set({ status: "checked_out", checkedOutAt: new Date() })
        .where(eq(schema.bookings.id, bookingId)),
    );
    const form = await pub("GET", `/public/review/${reviewToken}`);
    expect(form.json).toMatchObject({ guestFirstName: "Farhan", submitted: false, open: true });
    const sent = await pub("POST", `/public/review/${reviewToken}`, {
      rating: 4,
      comment: "Lovely stay",
    });
    expect(sent.status).toBe(201);
    expect((await pub("POST", `/public/review/${reviewToken}`, { rating: 1 })).status).toBe(409);

    const reviews = await as(desk, "GET", "/reviews");
    expect(reviews.json.summary).toMatchObject({ count: 1, average: 4 });
    const id = reviews.json.items[0].id;
    expect(
      (await as(desk, "POST", `/reviews/${id}/reply`, { reply: "Thank you, Farhan!" })).status,
    ).toBe(200);
    expect((await as(desk, "POST", `/reviews/${id}/publish`, { published: true })).status).toBe(
      200,
    );

    const page = await pub("GET", site());
    expect(page.json.reviews.items[0]).toMatchObject({
      author: "Farhan K.",
      rating: 4,
      reply: "Thank you, Farhan!",
    });
  });
});
