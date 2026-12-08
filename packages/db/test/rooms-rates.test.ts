import { randomUUID } from "node:crypto";
import { createGetAvailability } from "@resovia/core/rates";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../src/client";
import { availabilityLoader } from "../src/rooms/availability-loader";
import * as s from "../src/schema/index";
import { seedRoomsAndRates } from "../src/seed/rooms";
import { withTenant } from "../src/with-tenant";
import { TEST_APP_URL, TEST_OWNER_URL } from "./env";

const app = createDb(TEST_APP_URL);
const owner = createDb(TEST_OWNER_URL);

const A = randomUUID();
const B = randomUUID();
const ids: Record<string, { property: string; roomType: string; room: string; discount: string }> =
  {};

const ROOM_TABLES = [
  "room_types",
  "rooms",
  "room_blocks",
  "rate_plans",
  "rate_overrides",
  "discounts",
  "promo_codes",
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

beforeAll(async () => {
  const db = owner.db;
  await db.insert(s.plans).values({ code: "ultra", name: "Ultra" }).onConflictDoNothing();
  for (const tenantId of [A, B]) {
    await db
      .insert(s.tenants)
      .values({ id: tenantId, name: `T-${tenantId}`, slug: `rr-${tenantId}` });
    const [p] = await db
      .insert(s.properties)
      .values({ tenantId, type: "resort", name: `P-${tenantId}`, slug: "main" })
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
    await db
      .insert(s.roomBlocks)
      .values({ ...base, roomId: room!.id, startDate: "2027-01-10", endDate: "2027-01-12" });
    await db.insert(s.ratePlans).values({
      ...base,
      kind: "weekend",
      name: "Weekend",
      adjustmentMode: "percent",
      adjustmentValue: 2000,
    });
    await db
      .insert(s.rateOverrides)
      .values({ ...base, roomTypeId: rt!.id, date: "2027-01-04", closed: true });
    const [d] = await db
      .insert(s.discounts)
      .values({ ...base, name: "Ten", type: "percent", value: 1000 })
      .returning();
    await db.insert(s.promoCodes).values({ ...base, discountId: d!.id, code: "SAVE10" });
    ids[tenantId] = { property: p!.id, roomType: rt!.id, room: room!.id, discount: d!.id };
  }
});

afterAll(async () => {
  await app.close();
  await owner.close();
});

const count = (tenantId: string | null, table: string) =>
  (tenantId
    ? withTenant(
        { tenantId },
        (tx) => tx.execute(sql.raw(`select count(*)::int as n from ${table}`)),
        app.db,
      )
    : app.db.transaction((tx) => tx.execute(sql.raw(`select count(*)::int as n from ${table}`)))
  ).then((res) => (res.rows[0] as { n: number }).n);

describe("rooms and rates: row level security", () => {
  it.each(ROOM_TABLES)("tenant A sees only its own rows in %s", async (table) => {
    expect(await count(A, table)).toBe(1);
  });

  it.each(ROOM_TABLES)("with no tenant set, %s returns zero rows", async (table) => {
    expect(await count(null, table)).toBe(0);
  });

  it("tenant A cannot insert a room type for tenant B", async () => {
    const msg = await pgError(
      withTenant(
        { tenantId: A },
        (tx) =>
          tx.insert(s.roomTypes).values({
            tenantId: B,
            propertyId: ids[B]!.property,
            code: "X",
            name: "X",
            baseRatePaisa: 1,
          }),
        app.db,
      ),
    );
    expect(msg).toMatch(/row-level security/);
  });

  it("tenant A cannot attach its room to tenant B's room type", async () => {
    const msg = await pgError(
      withTenant(
        { tenantId: A },
        (tx) =>
          tx.insert(s.rooms).values({
            tenantId: A,
            propertyId: ids[A]!.property,
            roomTypeId: ids[B]!.roomType,
            number: "999",
          }),
        app.db,
      ),
    );
    expect(msg).toMatch(/foreign key/);
  });

  it("tenant A cannot update tenant B's rate overrides", async () => {
    const updated = await withTenant(
      { tenantId: A },
      (tx) =>
        tx
          .update(s.rateOverrides)
          .set({ closed: false })
          .where(eq(s.rateOverrides.roomTypeId, ids[B]!.roomType))
          .returning(),
      app.db,
    );
    expect(updated).toHaveLength(0);
  });
});

describe("rooms and rates: constraints", () => {
  const asA = <T>(fn: Parameters<typeof withTenant<T>>[1]) =>
    withTenant({ tenantId: A }, fn, app.db);

  it("rejects an out-of-order period that overlaps another for the same room", async () => {
    const msg = await pgError(
      asA((tx) =>
        tx.insert(s.roomBlocks).values({
          tenantId: A,
          propertyId: ids[A]!.property,
          roomId: ids[A]!.room,
          startDate: "2027-01-11",
          endDate: null,
        }),
      ),
    );
    expect(msg).toMatch(/room_blocks_no_overlap/);
  });

  it("allows a block that starts on the day another ends", async () => {
    const rows = await asA((tx) =>
      tx
        .insert(s.roomBlocks)
        .values({
          tenantId: A,
          propertyId: ids[A]!.property,
          roomId: ids[A]!.room,
          startDate: "2027-01-12",
          endDate: "2027-01-13",
        })
        .returning(),
    );
    expect(rows).toHaveLength(1);
  });

  it("rejects a block whose end is not after its start", async () => {
    const msg = await pgError(
      asA((tx) =>
        tx.insert(s.roomBlocks).values({
          tenantId: A,
          propertyId: ids[A]!.property,
          roomId: ids[A]!.room,
          startDate: "2027-02-05",
          endDate: "2027-02-05",
        }),
      ),
    );
    expect(msg).toMatch(/room_blocks_range_ck/);
  });

  it("rejects a duplicate room number in the same property", async () => {
    const msg = await pgError(
      asA((tx) =>
        tx.insert(s.rooms).values({
          tenantId: A,
          propertyId: ids[A]!.property,
          roomTypeId: ids[A]!.roomType,
          number: "101",
        }),
      ),
    );
    expect(msg).toMatch(/rooms_property_number_uq/);
  });

  it("treats promo codes as case-insensitive within a tenant but not across tenants", async () => {
    const msg = await pgError(
      asA((tx) =>
        tx.insert(s.promoCodes).values({
          tenantId: A,
          propertyId: ids[A]!.property,
          discountId: ids[A]!.discount,
          code: "save10",
        }),
      ),
    );
    expect(msg).toMatch(/promo_codes_tenant_code_uq/);
  });

  it("rejects a percentage discount above 100%", async () => {
    const msg = await pgError(
      asA((tx) =>
        tx.insert(s.discounts).values({
          tenantId: A,
          propertyId: ids[A]!.property,
          name: "Too much",
          type: "percent",
          value: 10_001,
        }),
      ),
    );
    expect(msg).toMatch(/discounts_value_ck/);
  });

  it("rejects a seasonal rule without a start date and weekdays outside 0–6", async () => {
    const base = {
      tenantId: A,
      propertyId: ids[A]!.property,
      name: "x",
      adjustmentMode: "amount" as const,
      adjustmentValue: 1,
    };
    expect(
      await pgError(asA((tx) => tx.insert(s.ratePlans).values({ ...base, kind: "seasonal" }))),
    ).toMatch(/rate_plans_season_ck/);
    expect(
      await pgError(
        asA((tx) => tx.insert(s.ratePlans).values({ ...base, kind: "weekend", daysOfWeek: [7] })),
      ),
    ).toMatch(/rate_plans_dow_ck/);
  });

  it("allows one override per room type per night", async () => {
    const msg = await pgError(
      asA((tx) =>
        tx.insert(s.rateOverrides).values({
          tenantId: A,
          propertyId: ids[A]!.property,
          roomTypeId: ids[A]!.roomType,
          date: "2027-01-04",
          pricePaisa: 1,
        }),
      ),
    );
    expect(msg).toMatch(/rate_overrides_type_date_uq/);
  });
});

describe("availability from the database", () => {
  it("reads blocks, rules and overrides through RLS", async () => {
    const grid = await withTenant(
      { tenantId: A },
      (tx) =>
        createGetAvailability(availabilityLoader(tx))(ids[A]!.property, "2027-01-01", "2027-01-12"),
      app.db,
    );
    expect(grid).toHaveLength(1);
    const days = new Map(grid[0]!.days.map((d) => [d.date, d]));
    expect(days.get("2027-01-01")).toMatchObject({
      price: 600_000,
      priceSource: "weekend",
      free: 1,
    });
    expect(days.get("2027-01-03")).toMatchObject({ price: 500_000, priceSource: "base" });
    expect(days.get("2027-01-04")).toMatchObject({ closed: true });
    expect(days.get("2027-01-10")).toMatchObject({ blocked: 1, free: 0 });
    expect(days.get("2027-01-11")).toMatchObject({ blocked: 1, free: 0 });
  });

  it("returns nothing for another tenant's property", async () => {
    const grid = await withTenant(
      { tenantId: A },
      (tx) =>
        createGetAvailability(availabilityLoader(tx))(ids[B]!.property, "2027-01-01", "2027-01-03"),
      app.db,
    );
    expect(grid).toEqual([]);
  });
});

describe("demo seed", () => {
  it("creates 3 room types and 18 rooms once", async () => {
    const tenantId = randomUUID();
    await owner.db
      .insert(s.tenants)
      .values({ id: tenantId, name: "Seed", slug: `seed-${tenantId}` });
    const [p] = await owner.db
      .insert(s.properties)
      .values({ tenantId, type: "resort", name: "Seed", slug: "main" })
      .returning();
    const first = await withTenant(
      { tenantId },
      (tx) => seedRoomsAndRates(tx, { tenantId, propertyId: p!.id }),
      app.db,
    );
    const again = await withTenant(
      { tenantId },
      (tx) => seedRoomsAndRates(tx, { tenantId, propertyId: p!.id }),
      app.db,
    );
    expect(first).toEqual({ roomTypes: 3, rooms: 18 });
    expect(again).toEqual({ roomTypes: 0, rooms: 0 });
  });
});
