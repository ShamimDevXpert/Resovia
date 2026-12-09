import { randomUUID } from "node:crypto";
import { addDays, todayIn } from "@resovia/core/rates";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../src/client";
import {
  claimDueMessages,
  CommsError,
  createOnlineBooking,
  ensureWebsite,
  lookupGuestPortal,
  lookupWebsite,
  publishSite,
  queueStayMessage,
  recordSendOutcome,
  saveAutomation,
  sendGuestChat,
  sendStaffChat,
  sweepAutomations,
  tenantsWithMessages,
  zonedInstant,
} from "../src/communication/index";
import * as s from "../src/schema/index";
import { withTenant } from "../src/with-tenant";
import { TEST_APP_URL, TEST_OWNER_URL } from "./env";

const app = createDb(TEST_APP_URL);
const owner = createDb(TEST_OWNER_URL);
const T = randomUUID();
const OTHER = randomUUID();
const USER = `user-${T}`;
const TODAY = todayIn("Asia/Dhaka");
const D = (n: number) => addDays(TODAY, n);
const links = { appUrl: "https://app.test", rootDomain: "resovia.app" };
let propertyId = "";
let otherPropertyId = "";
let typeId = "";
let guestId = "";

const pgError = (p: Promise<unknown>) =>
  p.then(
    () => "no error",
    (e: { cause?: { message?: string }; message?: string }) => e.cause?.message ?? e.message ?? "",
  );

const inT = <R>(fn: Parameters<typeof withTenant<R>>[1], tenantId = T, pid = propertyId) =>
  withTenant({ tenantId, userId: USER, propertyId: pid }, fn, app.db);

const booking = async (over: Partial<typeof s.bookings.$inferInsert> = {}) => {
  const [b] = await owner.db
    .insert(s.bookings)
    .values({
      tenantId: T,
      propertyId,
      code: `BK-${String(Math.floor(Math.random() * 90000) + 10000)}`,
      guestId,
      source: "phone",
      status: "confirmed",
      checkIn: D(3),
      checkOut: D(5),
      totalPaisa: 1_000_000,
      createdBy: USER,
      ...over,
    })
    .returning();
  return b!;
};

beforeAll(async () => {
  for (const id of [T, OTHER])
    await owner.db.insert(s.tenants).values({ id, name: "Comms", slug: `comms-${id.slice(0, 8)}` });
  await owner.db
    .insert(s.subscriptions)
    .values({ tenantId: T, planCode: "business", status: "active" });
  const [p] = await owner.db
    .insert(s.properties)
    .values({
      tenantId: T,
      type: "hotel",
      name: "Lake View",
      slug: "main",
      phone: "+8801700000000",
    })
    .returning();
  propertyId = p!.id;
  const [p2] = await owner.db
    .insert(s.properties)
    .values({ tenantId: OTHER, type: "hotel", name: "Elsewhere", slug: "main" })
    .returning();
  otherPropertyId = p2!.id;
  const [rt] = await owner.db
    .insert(s.roomTypes)
    .values({ tenantId: T, propertyId, code: "DLX", name: "Deluxe", baseRatePaisa: 500_000 })
    .returning();
  typeId = rt!.id;
  await owner.db
    .insert(s.rooms)
    .values({ tenantId: T, propertyId, roomTypeId: typeId, number: "101" });
  const [g] = await owner.db
    .insert(s.guests)
    .values({
      tenantId: T,
      fullName: "Nusrat Jahan",
      phone: "01711000000",
      email: "n@example.test",
    })
    .returning();
  guestId = g!.id;
});

afterAll(async () => {
  await app.close();
  await owner.close();
});

describe("row level security", () => {
  it("keeps every new table inside its tenant", async () => {
    const b = await booking();
    await inT((tx) => sendStaffChat(tx, { tenantId: T, userId: USER }, propertyId, b.id, "Hello"));
    await inT((tx) => ensureWebsite(tx, { tenantId: T, userId: USER }, propertyId));
    for (const table of [s.chatMessages, s.websites, s.guestPortalLinks]) {
      const mine = await inT((tx) => tx.select().from(table));
      const theirs = await inT((tx) => tx.select().from(table), OTHER, otherPropertyId);
      expect(mine.length).toBeGreaterThan(0);
      expect(theirs).toHaveLength(0);
    }
    // The app role cannot delete chat lines or delivery rows.
    expect(await pgError(inT((tx) => tx.delete(s.chatMessages)))).toMatch(/permission denied/);
    expect(await pgError(inT((tx) => tx.delete(s.messageDeliveries)))).toMatch(/permission denied/);
    // Nor rewrite a chat line.
    expect(await pgError(inT((tx) => tx.update(s.chatMessages).set({ body: "edited" })))).toMatch(
      /permission denied/,
    );
  });

  it("finds a website by host only while it is live", async () => {
    const w = await inT((tx) => ensureWebsite(tx, { tenantId: T, userId: USER }, propertyId));
    expect(await lookupWebsite("subdomain", w.subdomain, app.db)).toBeNull();
    await inT((tx) =>
      publishSite(tx, { tenantId: T, userId: USER }, propertyId, true, "resovia.app"),
    );
    expect(await lookupWebsite("subdomain", w.subdomain.toUpperCase(), app.db)).toMatchObject({
      tenantId: T,
      propertyId,
    });
    expect(await lookupWebsite("custom", "nobody.example.com", app.db)).toBeNull();
  });
});

describe("guest chat", () => {
  it("closes two weeks after check-out and limits floods", async () => {
    const old = await booking({ status: "checked_out", checkIn: D(-30), checkOut: D(-20) });
    const token = await inT(async (tx) => {
      await sendStaffChat(tx, { tenantId: T, userId: USER }, propertyId, old.id, "Thanks!");
      const [l] = await tx
        .select()
        .from(s.guestPortalLinks)
        .where(eq(s.guestPortalLinks.bookingId, old.id));
      return l!.token;
    });
    const ref = (await lookupGuestPortal(token, app.db))!;
    await expect(inT((tx) => sendGuestChat(tx, ref, "hello?"))).rejects.toMatchObject({
      code: "chat_closed",
    });

    const live = await booking();
    const liveRef = { tenantId: T, propertyId, bookingId: live.id };
    await inT(async (tx) => {
      for (let i = 0; i < 20; i += 1) await sendGuestChat(tx, liveRef, `msg ${i}`);
    });
    await expect(inT((tx) => sendGuestChat(tx, liveRef, "one more"))).rejects.toBeInstanceOf(
      CommsError,
    );
  });
});

describe("automatic messages", () => {
  it("queues pre-arrival once, at the local send time, and leases due rows", async () => {
    const actor = { tenantId: T, userId: USER };
    const enabledAt = new Date(Date.now() - 86_400_000);
    await inT((tx) =>
      saveAutomation(
        tx,
        actor,
        propertyId,
        "pre_arrival",
        { enabled: true, channels: ["sms", "email"], offset: 1, sendTime: "10:00" },
        enabledAt,
      ),
    );
    const b = await booking({
      checkIn: D(1),
      checkOut: D(2),
      createdAt: new Date(Date.now() - 5 * 86_400_000),
    });

    // Before 10:00 the day before arrival: nothing.
    const early = zonedInstant(TODAY, "09:00", "Asia/Dhaka");
    expect((await inT((tx) => sweepAutomations(tx, links, early))).queued).toBe(0);
    const at = zonedInstant(TODAY, "10:05", "Asia/Dhaka");
    const first = await inT((tx) => sweepAutomations(tx, links, at));
    expect(first.queued).toBeGreaterThanOrEqual(2);
    expect((await inT((tx) => sweepAutomations(tx, links, at))).queued).toBe(0);

    const rows = await inT((tx) =>
      tx.select().from(s.messageDeliveries).where(eq(s.messageDeliveries.bookingId, b.id)),
    );
    expect(rows.map((r) => r.channel).sort()).toEqual(["email", "sms"]);
    expect(rows.find((r) => r.channel === "sms")).toMatchObject({
      toAddress: "+8801711000000",
      status: "queued",
    });
    expect(rows[0]!.body).toContain("Lake View");
    expect(rows[0]!.body).toContain("https://app.test/stay/");

    expect(await tenantsWithMessages(app.db, at)).toContain(T);

    const claimed = await inT((tx) => claimDueMessages(tx, at));
    expect(claimed.map((c) => c.bookingId)).toContain(b.id);
    // Leased: a second worker gets nothing.
    expect(await inT((tx) => claimDueMessages(tx, at))).toHaveLength(0);
    for (const m of claimed) {
      await inT((tx) =>
        recordSendOutcome(
          tx,
          m,
          m.channel === "sms"
            ? { ok: true, provider: "log", providerMessageId: null }
            : { ok: false, provider: "log", error: "timeout", retry: true },
          at,
        ),
      );
    }
    const after = await inT((tx) =>
      tx.select().from(s.messageDeliveries).where(eq(s.messageDeliveries.bookingId, b.id)),
    );
    expect(after.find((r) => r.channel === "sms")).toMatchObject({
      status: "sent",
      provider: "log",
    });
    // A retryable failure goes back in the queue with a back-off.
    const email = after.find((r) => r.channel === "email")!;
    expect(email.status).toBe("queued");
    expect(email.dueAt.getTime()).toBeGreaterThan(at.getTime());
  });

  it("skips a channel the guest can't receive and says why", async () => {
    const [g] = await owner.db
      .insert(s.guests)
      .values({ tenantId: T, fullName: "No Email", phone: "01811000000" })
      .returning();
    const b = await booking({ guestId: g!.id });
    await inT((tx) =>
      queueStayMessage(tx, {
        tenantId: T,
        propertyId,
        bookingId: b.id,
        event: "booking_confirmed",
        channels: ["email"],
        dueAt: new Date(),
        links,
      }),
    );
    const [row] = await inT((tx) =>
      tx.select().from(s.messageDeliveries).where(eq(s.messageDeliveries.bookingId, b.id)),
    );
    expect(row).toMatchObject({ status: "skipped", error: "no_email", toAddress: null });
  });
});

describe("online booking", () => {
  it("creates a confirmed website booking with a room and a stay link", async () => {
    const made = await inT((tx) =>
      createOnlineBooking(
        tx,
        { tenantId: T, propertyId },
        {
          checkIn: D(60),
          checkOut: D(62),
          rooms: [{ roomTypeId: typeId, adults: 2, children: 0 }],
          guest: { fullName: "Nusrat Jahan", phone: "+8801711000000" },
        },
      ),
    );
    expect(made.payAtProperty).toBe(true);
    const [b] = await inT((tx) => tx.select().from(s.bookings).where(eq(s.bookings.id, made.id)));
    // Same name and mobile: the existing profile is reused.
    expect(b).toMatchObject({
      source: "website",
      status: "confirmed",
      guestId,
      createdBy: "system:website",
    });
    const [line] = await inT((tx) =>
      tx.select().from(s.bookingRooms).where(eq(s.bookingRooms.bookingId, made.id)),
    );
    expect(line!.roomId).not.toBeNull();

    // The only room is taken now.
    await expect(
      inT((tx) =>
        createOnlineBooking(
          tx,
          { tenantId: T, propertyId },
          {
            checkIn: D(61),
            checkOut: D(63),
            rooms: [{ roomTypeId: typeId, adults: 1, children: 0 }],
            guest: { fullName: "Second Guest", phone: "01911000000" },
          },
        ),
      ),
    ).rejects.toMatchObject({ code: "booking_refused", details: { reason: "sold_out" } });
  });
});
