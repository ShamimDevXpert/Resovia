import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../src/client";
import * as s from "../src/schema/index";
import { withTenant } from "../src/with-tenant";
import { TEST_APP_URL, TEST_OWNER_URL } from "./env";

const app = createDb(TEST_APP_URL);
const owner = createDb(TEST_OWNER_URL);

const A = randomUUID();
const B = randomUUID();
type Ids = { property: string; roomType: string; room: string; guest: string; booking: string };
const ids: Record<string, Ids> = {};

const BOOKING_TABLES = [
  "guests",
  "guest_documents",
  "booking_counters",
  "bookings",
  "booking_rooms",
  "payments",
  "property_events",
] as const;

async function pgError(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (err) {
    const e = err as { message: string; cause?: { message?: string } };
    return e.cause?.message ?? e.message;
  }
  throw new Error("expected the query to fail");
}

const line = (tenantId: string, fields: Partial<typeof s.bookingRooms.$inferInsert> = {}) => ({
  tenantId,
  propertyId: ids[tenantId]!.property,
  bookingId: ids[tenantId]!.booking,
  roomTypeId: ids[tenantId]!.roomType,
  roomId: ids[tenantId]!.room,
  checkIn: "2027-03-01",
  checkOut: "2027-03-03",
  nightlyRates: [500_000, 500_000],
  ...fields,
});

const asTenant = <T>(tenantId: string, fn: Parameters<typeof withTenant<T>>[1]) =>
  withTenant({ tenantId, userId: "user-1" }, fn, app.db);

beforeAll(async () => {
  const db = owner.db;
  await db.insert(s.plans).values({ code: "ultra", name: "Ultra" }).onConflictDoNothing();
  for (const tenantId of [A, B]) {
    await db
      .insert(s.tenants)
      .values({ id: tenantId, name: `T-${tenantId}`, slug: `bk-${tenantId}` });
    const [p] = await db
      .insert(s.properties)
      .values({ tenantId, type: "hotel", name: `P-${tenantId}`, slug: "main" })
      .returning();
    const base = { tenantId, propertyId: p!.id };
    const [rt] = await db
      .insert(s.roomTypes)
      .values({ ...base, code: "DLX", name: "Deluxe", baseRatePaisa: 500_000 })
      .returning();
    const [room] = await db
      .insert(s.rooms)
      .values({ ...base, roomTypeId: rt!.id, number: "101", floor: 1 })
      .returning();
    const [guest] = await db
      .insert(s.guests)
      .values({ tenantId, fullName: "Rahim Uddin" })
      .returning();
    const [booking] = await db
      .insert(s.bookings)
      .values({
        ...base,
        code: "BK-0001",
        guestId: guest!.id,
        source: "phone",
        checkIn: "2027-03-01",
        checkOut: "2027-03-03",
        createdBy: "user-1",
      })
      .returning();
    ids[tenantId] = {
      property: p!.id,
      roomType: rt!.id,
      room: room!.id,
      guest: guest!.id,
      booking: booking!.id,
    };
    await db.insert(s.bookingRooms).values(line(tenantId));
    await db.insert(s.bookingCounters).values({ ...base, lastValue: 1 });
    await db.insert(s.guestDocuments).values({
      tenantId,
      guestId: guest!.id,
      kind: "nid",
      numberLast4: "1234",
      r2Key: `tenants/${tenantId}/guests/${guest!.id}/${randomUUID()}`,
      contentType: "image/jpeg",
      sizeBytes: 1000,
      uploadedBy: "user-1",
    });
    await db.insert(s.payments).values({
      ...base,
      bookingId: booking!.id,
      method: "bkash",
      amountPaisa: 200_000,
      isDeposit: true,
      receivedBy: "user-1",
    });
    await db.insert(s.propertyEvents).values({
      ...base,
      topic: "booking.created",
      entityId: booking!.id,
      version: 1,
    });
  }
});

afterAll(async () => {
  await app.close();
  await owner.close();
});

const count = (tenantId: string | null, table: string) =>
  (tenantId
    ? asTenant(tenantId, (tx) => tx.execute(sql.raw(`select count(*)::int as n from ${table}`)))
    : app.db.transaction((tx) => tx.execute(sql.raw(`select count(*)::int as n from ${table}`)))
  ).then((res) => (res.rows[0] as { n: number }).n);

describe("bookings: row level security", () => {
  it.each(BOOKING_TABLES)("tenant A sees only its own rows in %s", async (table) => {
    expect(await count(A, table)).toBe(1);
  });

  it.each(BOOKING_TABLES)("with no tenant set, %s returns zero rows", async (table) => {
    expect(await count(null, table)).toBe(0);
  });

  it("tenant A cannot insert a guest for tenant B", async () => {
    const msg = await pgError(
      asTenant(A, (tx) => tx.insert(s.guests).values({ tenantId: B, fullName: "X" })),
    );
    expect(msg).toMatch(/row-level security/);
  });

  it("tenant A cannot book tenant B's room", async () => {
    const msg = await pgError(
      asTenant(A, (tx) =>
        tx
          .insert(s.bookingRooms)
          .values(
            line(A, {
              roomId: ids[B]!.room,
              checkIn: "2027-05-01",
              checkOut: "2027-05-02",
              nightlyRates: [1],
            }),
          ),
      ),
    );
    expect(msg).toMatch(/foreign key/);
  });

  it("tenant A cannot hang a booking on tenant B's guest", async () => {
    const msg = await pgError(
      asTenant(A, (tx) =>
        tx.insert(s.bookings).values({
          tenantId: A,
          propertyId: ids[A]!.property,
          code: "BK-0099",
          guestId: ids[B]!.guest,
          source: "direct",
          checkIn: "2027-05-01",
          checkOut: "2027-05-02",
          createdBy: "user-1",
        }),
      ),
    );
    expect(msg).toMatch(/foreign key/);
  });
});

describe("bookings: append-only ledgers", () => {
  it.each(["payments", "property_events"])("the app cannot update or delete %s", async (table) => {
    expect(
      await pgError(
        asTenant(A, (tx) => tx.execute(sql.raw(`update ${table} set tenant_id = tenant_id`))),
      ),
    ).toMatch(/permission denied/);
    expect(await pgError(asTenant(A, (tx) => tx.execute(sql.raw(`delete from ${table}`))))).toMatch(
      /permission denied/,
    );
  });
});

describe("bookings: no double booking", () => {
  it("refuses an overlapping stay in the same room", async () => {
    const msg = await pgError(
      asTenant(A, (tx) =>
        tx
          .insert(s.bookingRooms)
          .values(line(A, { checkIn: "2027-03-02", checkOut: "2027-03-04" })),
      ),
    );
    expect(msg).toMatch(/booking_rooms_no_double_booking/);
  });

  it("allows a back-to-back stay that arrives on the check-out day", async () => {
    const [row] = await asTenant(A, (tx) =>
      tx
        .insert(s.bookingRooms)
        .values(line(A, { checkIn: "2027-03-03", checkOut: "2027-03-04", nightlyRates: [1] }))
        .returning(),
    );
    expect(row?.stay).toBe("[2027-03-03,2027-03-04)");
    await owner.db.execute(sql`delete from booking_rooms where id = ${row!.id}`);
  });

  it("allows overlaps in the No room lane", async () => {
    await expect(
      asTenant(A, async (tx) => {
        await tx.insert(s.bookingRooms).values(line(A, { roomId: null }));
        await tx.insert(s.bookingRooms).values(line(A, { roomId: null }));
        return "ok";
      }).then(async (result) => {
        await owner.db.execute(sql`delete from booking_rooms where room_id is null`);
        return result;
      }),
    ).resolves.toBe("ok");
  });

  it("lets a cancelled stay give its room back", async () => {
    await expect(
      asTenant(A, async (tx) => {
        await tx
          .insert(s.bookingRooms)
          .values(
            line(A, { checkIn: "2027-03-02", checkOut: "2027-03-04", holdsInventory: false }),
          );
        return "ok";
      }),
    ).resolves.toBe("ok");
  });

  it("the same room number in two tenants never clashes", async () => {
    // Both tenants already hold room 101 on 2027-03-01..03 from the seed.
    expect(await count(A, "booking_rooms")).toBeGreaterThanOrEqual(1);
    expect(await count(B, "booking_rooms")).toBe(1);
  });

  it("requires one price per night", async () => {
    const msg = await pgError(
      asTenant(A, (tx) =>
        tx.insert(s.bookingRooms).values(line(A, { roomId: null, nightlyRates: [500_000] })),
      ),
    );
    expect(msg).toMatch(/booking_rooms_rates_ck/);
  });

  it("refuses a malformed booking code", async () => {
    const msg = await pgError(
      asTenant(A, (tx) =>
        tx.insert(s.bookings).values({
          tenantId: A,
          propertyId: ids[A]!.property,
          code: "BK-1",
          guestId: ids[A]!.guest,
          source: "direct",
          checkIn: "2027-05-01",
          checkOut: "2027-05-02",
          createdBy: "user-1",
        }),
      ),
    );
    expect(msg).toMatch(/bookings_code_ck/);
  });
});
