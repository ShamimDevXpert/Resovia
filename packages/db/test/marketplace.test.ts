import { randomUUID } from "node:crypto";
import { addDays, todayIn } from "@resovia/core/rates";
import { defaultSiteContent } from "@resovia/core/website";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../src/client";
import { changeBookingStatus } from "../src/bookings/status";
import {
  createMarketplaceBooking,
  ensureGuestAccount,
  expireHolds,
  findMyBooking,
  getGuestAccount,
  listingCard,
  lookupListing,
  marketplaceDirectory,
  MarketplaceError,
  myBookingDetail,
  myBookings,
  onlinePaymentRef,
  saveListing,
  settleOnlinePayment,
  startOnlinePayment,
  tenantsWithDueHolds,
  updateGuestAccount,
} from "../src/marketplace/index";
import * as s from "../src/schema/index";
import { withTenant, withUser } from "../src/with-tenant";
import { TEST_APP_URL, TEST_OWNER_URL } from "./env";

const app = createDb(TEST_APP_URL);
const owner = createDb(TEST_OWNER_URL);
const T = randomUUID();
const OTHER = randomUUID();
const STAFF = `staff-${T}`;
const GUEST = `guest-${T}`;
const STRANGER = `stranger-${T}`;
const TODAY = todayIn("Asia/Dhaka");
const D = (n: number) => addDays(TODAY, n);
const SLUG = `mkt-${T.slice(0, 8)}`;
let propertyId = "";
let typeId = "";

const inT = <R>(fn: Parameters<typeof withTenant<R>>[1], tenantId = T) =>
  withTenant({ tenantId, userId: STAFF, propertyId }, fn, app.db);
const asUser = <R>(userId: string, fn: Parameters<typeof withUser<R>>[1]) =>
  withUser({ userId }, fn, app.db);
const ref = () => ({ tenantId: T, propertyId });
const pgError = (p: Promise<unknown>) =>
  p.then(
    () => "no error",
    (e: { cause?: { message?: string }; message?: string }) => e.cause?.message ?? e.message ?? "",
  );

beforeAll(async () => {
  for (const id of [GUEST, STRANGER, STAFF]) {
    await owner.db.insert(s.user).values({ id, name: "Rafi Ahmed", email: `${id}@example.test` });
  }
  for (const id of [T, OTHER])
    await owner.db.insert(s.tenants).values({ id, name: "Mkt", slug: `mkt-${id.slice(0, 8)}` });
  await owner.db
    .insert(s.subscriptions)
    .values({ tenantId: T, planCode: "business", status: "active" });
  await owner.db
    .update(s.plans)
    .set({ bookingCommissionBps: 800 })
    .where(eq(s.plans.code, "business"));
  const [p] = await owner.db
    .insert(s.properties)
    .values({
      tenantId: T,
      type: "resort",
      name: "Sea Pearl Test",
      slug: "main",
      city: "Cox's Bazar",
    })
    .returning();
  propertyId = p!.id;
  const [rt] = await owner.db
    .insert(s.roomTypes)
    .values({
      tenantId: T,
      propertyId,
      code: "DLX",
      name: "Deluxe",
      baseRatePaisa: 500_000,
      maxAdults: 2,
      maxOccupancy: 3,
    })
    .returning();
  typeId = rt!.id;
  for (const number of ["101", "102"]) {
    await owner.db.insert(s.rooms).values({ tenantId: T, propertyId, roomTypeId: typeId, number });
  }
  const content = defaultSiteContent("Sea Pearl Test");
  await owner.db.insert(s.websites).values({
    tenantId: T,
    propertyId,
    subdomain: SLUG,
    domainToken: "x".repeat(24),
    draft: content,
    published: content,
    publishedAt: new Date(),
    isLive: true,
  });
});

afterAll(async () => {
  await app.close();
  await owner.close();
});

describe("listing", () => {
  it("is hidden until the owner lists it, then found by city in English or Bangla", async () => {
    expect(await lookupListing(SLUG, app.db)).toBeNull();
    const saved = await inT((tx) =>
      saveListing(tx, { tenantId: T, userId: STAFF }, propertyId, {
        isListed: true,
        area: "Kolatoli",
        depositBps: 3000,
        allowPartial: true,
      }),
    );
    expect(saved.after.settings.isListed).toBe(true);
    expect(saved.after.commissionBps).toBe(800);
    expect(await lookupListing(SLUG, app.db)).toEqual(ref());
    const dir = await marketplaceDirectory(app.db);
    expect(dir.find((r) => r.slug === SLUG)).toMatchObject({
      city: "Cox's Bazar",
      area: "Kolatoli",
    });
  });

  it("refuses to list without a live website", async () => {
    await owner.db
      .update(s.websites)
      .set({ isLive: false })
      .where(eq(s.websites.propertyId, propertyId));
    const err = await inT((tx) =>
      saveListing(tx, { tenantId: T, userId: STAFF }, propertyId, {
        isListed: true,
        area: null,
        depositBps: 3000,
        allowPartial: true,
      }),
    ).catch((e) => e);
    expect(err).toBeInstanceOf(MarketplaceError);
    expect(err.code).toBe("website_not_live");
    // And the public directory drops it while the site is offline.
    expect(await lookupListing(SLUG, app.db)).toBeNull();
    await owner.db
      .update(s.websites)
      .set({ isLive: true })
      .where(eq(s.websites.propertyId, propertyId));
  });

  it("prices a search card for the dates and party", async () => {
    const card = await inT((tx) =>
      listingCard(tx, propertyId, { checkIn: D(5), checkOut: D(7), adults: 2, children: 0 }),
    );
    expect(card).toMatchObject({
      available: true,
      stayPrice: 1_000_000,
      fromPrice: 500_000,
      nights: 2,
    });
    const big = await inT((tx) =>
      listingCard(tx, propertyId, { checkIn: D(5), checkOut: D(7), adults: 5, children: 0 }),
    );
    expect(big.available).toBe(false);
  });
});

describe("guest account", () => {
  it("is seen only by its own user", async () => {
    await asUser(GUEST, (tx) =>
      ensureGuestAccount(tx, {
        id: GUEST,
        name: "Rafi Ahmed",
        email: `${GUEST}@example.test`,
        locale: "bn",
      }),
    );
    await asUser(GUEST, (tx) => updateGuestAccount(tx, GUEST, { phone: "01712345678" }));
    expect(await asUser(STRANGER, (tx) => getGuestAccount(tx, GUEST))).toBeNull();
    const mine = await asUser(GUEST, (tx) => getGuestAccount(tx, GUEST));
    expect(mine).toMatchObject({ fullName: "Rafi Ahmed", phone: "+8801712345678", locale: "bn" });
    // A stranger cannot write someone else's account.
    expect(
      await pgError(
        asUser(STRANGER, (tx) =>
          tx.insert(s.guestAccounts).values({ userId: GUEST, fullName: "Nope" }),
        ),
      ),
    ).toMatch(/row-level security|duplicate/);
  });
});

describe("booking and payment", () => {
  let bookingId = "";
  let tranId = "";
  const account = () => asUser(GUEST, (tx) => getGuestAccount(tx, GUEST)).then((a) => a!);

  it("creates a tentative marketplace booking that holds the rooms", async () => {
    const a = await account();
    const now = new Date();
    const b = await inT((tx) =>
      createMarketplaceBooking(
        tx,
        ref(),
        a,
        {
          checkIn: D(5),
          checkOut: D(7),
          rooms: [{ roomTypeId: typeId, adults: 2, children: 0 }],
          choice: "partial",
        },
        now,
      ),
    );
    bookingId = b.bookingId;
    // ৳10,000 + 10% SC + 15% VAT = ৳12,650; 30% = ৳3,795.
    expect(b).toMatchObject({ roomRevenue: 1_000_000, stayTotal: 1_265_000, dueNow: 379_500 });
    const [row] = await owner.db.select().from(s.bookings).where(eq(s.bookings.id, bookingId));
    expect(row).toMatchObject({ source: "marketplace", status: "tentative" });
    // The rooms are held: one Deluxe left.
    const card = await inT((tx) =>
      listingCard(tx, propertyId, { checkIn: D(5), checkOut: D(7), adults: 4, children: 0 }),
    );
    expect(card.available).toBe(false);
    expect(await findMyBooking(GUEST, bookingId, app.db)).toMatchObject({ tenantId: T });
    expect(await findMyBooking(STRANGER, bookingId, app.db)).toBeNull();
  });

  it("needs a mobile number on the account", async () => {
    await owner.db.insert(s.guestAccounts).values({ userId: STRANGER, fullName: "No Phone" });
    const a = await asUser(STRANGER, (tx) => getGuestAccount(tx, STRANGER));
    const err = await inT((tx) =>
      createMarketplaceBooking(tx, ref(), a!, {
        checkIn: D(9),
        checkOut: D(10),
        rooms: [{ roomTypeId: typeId, adults: 1, children: 0 }],
        choice: "full",
      }),
    ).catch((e) => e);
    expect(err.code).toBe("phone_required");
  });

  it("starts a gateway attempt only for the guest who booked", async () => {
    const r = { ...ref(), bookingId };
    const err = await inT((tx) =>
      startOnlinePayment(tx, r, STRANGER, { method: "bkash", gateway: "mock" }),
    ).catch((e) => e);
    expect(err.code).toBe("not_found");
    const started = await inT((tx) =>
      startOnlinePayment(tx, r, GUEST, { method: "bkash", gateway: "mock" }),
    );
    tranId = started.tranId;
    expect(started.amount).toBe(379_500);
    expect(await onlinePaymentRef(tranId, app.db)).toEqual(r);
  });

  it("refuses a wrong amount, then confirms on success and records commission once", async () => {
    const r = { ...ref(), bookingId };
    const bad = await inT((tx) =>
      settleOnlinePayment(tx, r, { tranId, status: "succeeded", amountPaisa: 1 }),
    ).catch((e) => e);
    expect(bad.code).toBe("amount_mismatch");

    const ok = await inT((tx) =>
      settleOnlinePayment(tx, r, {
        tranId,
        status: "succeeded",
        amountPaisa: 379_500,
        gatewayRef: "BANK1",
      }),
    );
    expect(ok).toMatchObject({ replay: false, status: "succeeded", needsRefund: false });
    const again = await inT((tx) =>
      settleOnlinePayment(tx, r, { tranId, status: "succeeded", amountPaisa: 379_500 }),
    );
    expect(again.replay).toBe(true);

    const [b] = await owner.db.select().from(s.bookings).where(eq(s.bookings.id, bookingId));
    expect(b!.status).toBe("confirmed");
    const pays = await owner.db
      .select()
      .from(s.payments)
      .where(eq(s.payments.bookingId, bookingId));
    expect(pays).toHaveLength(1);
    expect(pays[0]).toMatchObject({ method: "online", amountPaisa: 379_500, isDeposit: true });
    expect(pays[0]!.receiptNo).toBeTruthy();
    const comm = await owner.db
      .select()
      .from(s.bookingCommissions)
      .where(eq(s.bookingCommissions.bookingId, bookingId));
    expect(comm).toHaveLength(1);
    // 8% of room revenue (৳10,000), not of taxes.
    expect(comm[0]).toMatchObject({
      kind: "accrual",
      rateBps: 800,
      basePaisa: 1_000_000,
      amountPaisa: 80_000,
      planCode: "business",
    });

    const detail = await inT((tx) => myBookingDetail(tx, r));
    expect(detail).toMatchObject({
      state: "confirmed",
      paid: 379_500,
      balance: 885_500,
      payable: false,
    });
    expect(detail.stayToken).toMatch(/^[A-Za-z0-9_-]{24}$/);
    const list = await myBookings(GUEST, new Date(), app.db);
    expect(list.map((x) => x.bookingId)).toContain(bookingId);
    expect(await myBookings(STRANGER, new Date(), app.db)).toEqual([]);
  });

  it("keeps the commission ledger append-only", async () => {
    expect(
      await pgError(inT((tx) => tx.execute(sql`update booking_commissions set amount_paisa = 0`))),
    ).toMatch(/permission denied/);
    expect(await pgError(inT((tx) => tx.execute(sql`delete from booking_commissions`)))).toMatch(
      /permission denied/,
    );
    // Another business sees none of it.
    const other = await inT((tx) => tx.select().from(s.bookingCommissions), OTHER);
    expect(other).toEqual([]);
  });

  it("reverses the commission when the property cancels", async () => {
    const [b] = await owner.db.select().from(s.bookings).where(eq(s.bookings.id, bookingId));
    await inT((tx) =>
      changeBookingStatus(
        tx,
        { propertyId, bookingId, status: "cancelled", expectedVersion: b!.version },
        { tenantId: T, userId: STAFF },
      ),
    );
    const comm = await owner.db
      .select()
      .from(s.bookingCommissions)
      .where(eq(s.bookingCommissions.bookingId, bookingId));
    expect(comm.map((c) => [c.kind, c.amountPaisa])).toEqual(
      expect.arrayContaining([
        ["accrual", 80_000],
        ["reversal", -80_000],
      ]),
    );
  });

  it("releases an unpaid hold after 30 minutes and records late money for a refund", async () => {
    const a = await account();
    const t0 = new Date();
    const b = await inT((tx) =>
      createMarketplaceBooking(
        tx,
        ref(),
        a,
        {
          checkIn: D(12),
          checkOut: D(13),
          rooms: [{ roomTypeId: typeId, adults: 1, children: 0 }],
          choice: "full",
        },
        t0,
      ),
    );
    const r = { ...ref(), bookingId: b.bookingId };
    const started = await inT((tx) =>
      startOnlinePayment(tx, r, GUEST, { method: "any", gateway: "mock" }, t0),
    );
    const later = new Date(t0.getTime() + 31 * 60_000);
    expect(await tenantsWithDueHolds(later, app.db)).toContain(T);
    // A payment page opened in the last 15 minutes keeps it one more round.
    const soon = new Date(t0.getTime() + 31 * 60_000);
    expect(
      (await inT((tx) => expireHolds(tx, T, new Date(t0.getTime() + 10 * 60_000)))).expired,
    ).toBe(0);
    const res = await inT((tx) => expireHolds(tx, T, new Date(soon.getTime() + 15 * 60_000)));
    expect(res.expired).toBeGreaterThanOrEqual(1);
    const [row] = await owner.db.select().from(s.bookings).where(eq(s.bookings.id, b.bookingId));
    expect(row!.status).toBe("cancelled");
    const err = await inT((tx) =>
      startOnlinePayment(tx, r, GUEST, { method: "any", gateway: "mock" }),
    ).catch((e) => e);
    expect(err.code).toBe("hold_expired");

    // The gateway confirms afterwards: money is kept on the folio and flagged for refund.
    const late = await inT((tx) =>
      settleOnlinePayment(tx, r, {
        tranId: started.tranId,
        status: "succeeded",
        amountPaisa: b.dueNow,
      }),
    );
    expect(late).toMatchObject({ status: "succeeded", needsRefund: true });
    const comm = await owner.db
      .select()
      .from(s.bookingCommissions)
      .where(eq(s.bookingCommissions.bookingId, b.bookingId));
    expect(comm).toEqual([]);
  });

  it("charges no commission on walk-in or reception bookings", async () => {
    const all = await owner.db
      .select({ source: s.bookings.source })
      .from(s.bookingCommissions)
      .innerJoin(s.bookings, eq(s.bookings.id, s.bookingCommissions.bookingId));
    expect(all.every((x) => x.source === "marketplace")).toBe(true);
  });
});
