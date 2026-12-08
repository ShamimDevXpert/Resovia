import { randomUUID } from "node:crypto";
import { addDays, createGetAvailability } from "@resovia/core/rates";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  autoAssign,
  BookingError,
  businessDate,
  changeBookingStatus,
  createBooking,
  getBoard,
  getBookingDetail,
  listBookings,
  moveBookingLine,
  readPropertyEvents,
  recordPayment,
  type NewBooking,
} from "../src/bookings/index";
import { createDb } from "../src/client";
import { availabilityLoader } from "../src/rooms/availability-loader";
import * as s from "../src/schema/index";
import { withTenant } from "../src/with-tenant";
import { TEST_APP_URL, TEST_OWNER_URL } from "./env";

const app = createDb(TEST_APP_URL);
const owner = createDb(TEST_OWNER_URL);

const T = randomUUID();
const USER = "user-front-desk";
const TODAY = businessDate("Asia/Dhaka");
const D = (n: number) => addDays(TODAY, n);
let propertyId = "";
const types: Record<"deluxe" | "suite", string> = { deluxe: "", suite: "" };
const roomIds: Record<string, string> = {};

const ctx = { tenantId: T, userId: USER };
const inTenant = <R>(fn: Parameters<typeof withTenant<R>>[1]) =>
  withTenant({ tenantId: T, userId: USER, propertyId }, fn, app.db);

const booking = (over: Partial<NewBooking> = {}): NewBooking => ({
  propertyId,
  guest: { fullName: "Karim Ahmed", phone: "+8801711000000" },
  source: "phone",
  rooms: [{ roomTypeId: types.deluxe, roomId: null, checkIn: D(10), checkOut: D(12) }],
  ...over,
});

const expectBookingError = async (promise: Promise<unknown>, code: string) => {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(BookingError);
  expect((err as BookingError).code).toBe(code);
  return err as BookingError;
};

beforeAll(async () => {
  const db = owner.db;
  await db.insert(s.plans).values({ code: "ultra", name: "Ultra" }).onConflictDoNothing();
  await db.insert(s.tenants).values({ id: T, name: "Repo", slug: `repo-${T}` });
  const [p] = await db
    .insert(s.properties)
    .values({ tenantId: T, type: "hotel", name: "Sea View", slug: "main" })
    .returning();
  propertyId = p!.id;
  const base = { tenantId: T, propertyId };
  const [deluxe] = await db
    .insert(s.roomTypes)
    .values({ ...base, code: "DLX", name: "Deluxe", baseRatePaisa: 500_000, sortOrder: 1 })
    .returning();
  const [suite] = await db
    .insert(s.roomTypes)
    .values({ ...base, code: "STE", name: "Suite", baseRatePaisa: 1_200_000, sortOrder: 2 })
    .returning();
  types.deluxe = deluxe!.id;
  types.suite = suite!.id;
  for (const [number, typeId, floor] of [
    ["101", deluxe!.id, 1],
    ["102", deluxe!.id, 1],
    ["201", suite!.id, 2],
  ] as const) {
    const [room] = await db
      .insert(s.rooms)
      .values({ ...base, roomTypeId: typeId, number, floor })
      .returning();
    roomIds[number] = room!.id;
  }
});

afterAll(async () => {
  await app.close();
  await owner.close();
});

describe("createBooking", () => {
  it("prices from the rate table, numbers BK codes in order and records the deposit", async () => {
    const first = await inTenant((tx) =>
      createBooking(
        tx,
        booking({ deposit: { amount: 300_000, method: "bkash" }, depositDue: 300_000 }),
        ctx,
      ),
    );
    const second = await inTenant((tx) => createBooking(tx, booking(), ctx));
    expect(first.code).toMatch(/^BK-\d{4}$/);
    expect(Number(second.code.slice(3))).toBe(Number(first.code.slice(3)) + 1);
    expect(first.total).toBe(1_000_000);

    const detail = await inTenant((tx) => getBookingDetail(tx, propertyId, first.id));
    expect(detail?.totals).toMatchObject({
      total: 1_000_000,
      paid: 300_000,
      balance: 700_000,
      paymentState: "deposit_paid",
    });
    expect(detail?.rooms[0]).toMatchObject({ roomId: null, nights: 2, priceMode: "quoted" });
  });

  it("feeds getAvailability from booking_rooms", async () => {
    const grid = await inTenant((tx) =>
      createGetAvailability(availabilityLoader(tx))(propertyId, D(10), D(12)),
    );
    const deluxe = grid.find((g) => g.roomTypeId === types.deluxe)!;
    expect(deluxe.days.map((d) => d.free)).toEqual([0, 0]);
  });

  it("refuses a third Deluxe on nights where both are held", async () => {
    await expectBookingError(
      inTenant((tx) => createBooking(tx, booking(), ctx)),
      "no_availability",
    );
  });

  it("auto-assigns a free room and keeps a hand-set price as a deal", async () => {
    const made = await inTenant((tx) =>
      createBooking(
        tx,
        booking({
          rooms: [
            {
              roomTypeId: types.deluxe,
              roomId: "auto",
              checkIn: D(20),
              checkOut: D(21),
              nightlyRates: [450_000],
            },
          ],
        }),
        ctx,
      ),
    );
    const detail = await inTenant((tx) => getBookingDetail(tx, propertyId, made.id));
    expect(detail?.rooms[0]).toMatchObject({
      roomNumber: "101",
      priceMode: "deal",
      nightlyRates: [450_000],
    });
  });

  it("refuses arrivals in the past", async () => {
    await expectBookingError(
      inTenant((tx) =>
        createBooking(
          tx,
          booking({
            rooms: [{ roomTypeId: types.suite, roomId: null, checkIn: D(-1), checkOut: D(1) }],
          }),
          ctx,
        ),
      ),
      "invalid_request",
    );
  });
});

describe("the last room", () => {
  it("two people booking the last Suite at once: exactly one wins", async () => {
    const attempt = () =>
      inTenant((tx) =>
        createBooking(
          tx,
          booking({
            rooms: [{ roomTypeId: types.suite, roomId: null, checkIn: D(30), checkOut: D(32) }],
          }),
          ctx,
        ),
      ).then(
        () => "booked",
        (e: unknown) => (e instanceof BookingError ? e.code : String(e)),
      );
    const results = await Promise.all([attempt(), attempt()]);
    expect(results.sort()).toEqual(["booked", "no_availability"]);
  });

  it("two people picking the same room at once: exactly one wins", async () => {
    const attempt = () =>
      inTenant((tx) =>
        createBooking(
          tx,
          booking({
            rooms: [
              {
                roomTypeId: types.deluxe,
                roomId: roomIds["102"]!,
                checkIn: D(40),
                checkOut: D(41),
              },
            ],
          }),
          ctx,
        ),
      ).then(
        () => "booked",
        (e: unknown) => (e instanceof BookingError ? e.code : String(e)),
      );
    const results = await Promise.all([attempt(), attempt()]);
    expect(results.sort()).toEqual(["booked", "room_unavailable"]);
  });
});

describe("moveBookingLine", () => {
  it("moves a line into a room and bumps the version; a stale screen is refused", async () => {
    const made = await inTenant((tx) =>
      createBooking(
        tx,
        booking({
          rooms: [{ roomTypeId: types.deluxe, roomId: null, checkIn: D(50), checkOut: D(52) }],
        }),
        ctx,
      ),
    );
    const detail = await inTenant((tx) => getBookingDetail(tx, propertyId, made.id));
    const lineId = detail!.rooms[0]!.lineId;

    const moved = await inTenant((tx) =>
      moveBookingLine(
        tx,
        {
          propertyId,
          lineId,
          roomId: roomIds["101"]!,
          checkIn: D(51),
          expectedVersion: made.version,
        },
        ctx,
      ),
    );
    expect(moved).toMatchObject({
      kind: "ok",
      version: made.version + 1,
      line: { checkIn: D(51), checkOut: D(53) },
    });
    const after = await inTenant((tx) => getBookingDetail(tx, propertyId, made.id));
    expect(after).toMatchObject({ checkIn: D(51), checkOut: D(53), version: made.version + 1 });

    await expectBookingError(
      inTenant((tx) =>
        moveBookingLine(
          tx,
          {
            propertyId,
            lineId,
            roomId: roomIds["102"]!,
            checkIn: D(51),
            expectedVersion: made.version,
          },
          ctx,
        ),
      ),
      "stale_version",
    );
  });

  it("asks keep or reprice across room types, then applies the answer", async () => {
    const made = await inTenant((tx) =>
      createBooking(
        tx,
        booking({
          rooms: [
            { roomTypeId: types.deluxe, roomId: roomIds["102"]!, checkIn: D(60), checkOut: D(61) },
          ],
        }),
        ctx,
      ),
    );
    const lineId = (await inTenant((tx) => getBookingDetail(tx, propertyId, made.id)))!.rooms[0]!
      .lineId;
    const ask = await inTenant((tx) =>
      moveBookingLine(
        tx,
        {
          propertyId,
          lineId,
          roomId: roomIds["201"]!,
          checkIn: D(60),
          expectedVersion: made.version,
        },
        ctx,
      ),
    );
    expect(ask).toMatchObject({
      kind: "needs_pricing_decision",
      keep: { total: 500_000 },
      reprice: { total: 1_200_000 },
    });

    const done = await inTenant((tx) =>
      moveBookingLine(
        tx,
        {
          propertyId,
          lineId,
          roomId: roomIds["201"]!,
          checkIn: D(60),
          pricing: "reprice",
          expectedVersion: made.version,
        },
        ctx,
      ),
    );
    expect(done).toMatchObject({ kind: "ok", total: 1_200_000 });
    const after = await inTenant((tx) => getBookingDetail(tx, propertyId, made.id));
    expect(after?.totals.total).toBe(1_200_000);
  });

  it("refuses an out-of-order room", async () => {
    await owner.db
      .insert(s.roomBlocks)
      .values({
        tenantId: T,
        propertyId,
        roomId: roomIds["102"]!,
        startDate: D(70),
        endDate: D(75),
      });
    const made = await inTenant((tx) =>
      createBooking(
        tx,
        booking({
          rooms: [
            { roomTypeId: types.deluxe, roomId: roomIds["101"]!, checkIn: D(71), checkOut: D(72) },
          ],
        }),
        ctx,
      ),
    );
    const lineId = (await inTenant((tx) => getBookingDetail(tx, propertyId, made.id)))!.rooms[0]!
      .lineId;
    const result = await inTenant((tx) =>
      moveBookingLine(
        tx,
        {
          propertyId,
          lineId,
          roomId: roomIds["102"]!,
          checkIn: D(71),
          expectedVersion: made.version,
        },
        ctx,
      ),
    );
    expect(result).toMatchObject({ kind: "refused", reason: "room_out_of_order" });
  });
});

describe("status, payments, assignment and the board", () => {
  it("checks in today's arrival, marks the room occupied, and cancel frees inventory", async () => {
    const walkIn = await inTenant((tx) =>
      createBooking(
        tx,
        booking({
          source: "walk_in",
          status: "checked_in",
          rooms: [
            { roomTypeId: types.suite, roomId: roomIds["201"]!, checkIn: TODAY, checkOut: D(1) },
          ],
        }),
        ctx,
      ),
    );
    expect(walkIn.code).toMatch(/^BK-/);
    const [room] = await owner.db.select().from(s.rooms).where(eq(s.rooms.id, roomIds["201"]!));
    expect(room?.status).toBe("occupied");

    const later = await inTenant((tx) =>
      createBooking(
        tx,
        booking({
          rooms: [{ roomTypeId: types.suite, roomId: null, checkIn: D(80), checkOut: D(81) }],
        }),
        ctx,
      ),
    );
    await expectBookingError(
      inTenant((tx) =>
        createBooking(
          tx,
          booking({
            rooms: [{ roomTypeId: types.suite, roomId: null, checkIn: D(80), checkOut: D(81) }],
          }),
          ctx,
        ),
      ),
      "no_availability",
    );
    await inTenant((tx) =>
      changeBookingStatus(
        tx,
        { propertyId, bookingId: later.id, status: "cancelled", expectedVersion: later.version },
        ctx,
      ),
    );
    await expect(
      inTenant((tx) =>
        createBooking(
          tx,
          booking({
            rooms: [{ roomTypeId: types.suite, roomId: null, checkIn: D(80), checkOut: D(81) }],
          }),
          ctx,
        ),
      ),
    ).resolves.toMatchObject({ code: expect.stringMatching(/^BK-/) });
  });

  it("refuses check-in before the arrival day and odd transitions", async () => {
    const made = await inTenant((tx) =>
      createBooking(
        tx,
        booking({
          rooms: [
            { roomTypeId: types.deluxe, roomId: roomIds["101"]!, checkIn: D(90), checkOut: D(91) },
          ],
        }),
        ctx,
      ),
    );
    await expectBookingError(
      inTenant((tx) =>
        changeBookingStatus(
          tx,
          { propertyId, bookingId: made.id, status: "checked_in", expectedVersion: made.version },
          ctx,
        ),
      ),
      "transition_refused",
    );
    await expectBookingError(
      inTenant((tx) =>
        changeBookingStatus(
          tx,
          { propertyId, bookingId: made.id, status: "checked_out", expectedVersion: made.version },
          ctx,
        ),
      ),
      "transition_refused",
    );
  });

  it("records a payment and moves the balance", async () => {
    const made = await inTenant((tx) =>
      createBooking(
        tx,
        booking({
          rooms: [{ roomTypeId: types.deluxe, roomId: null, checkIn: D(100), checkOut: D(101) }],
        }),
        ctx,
      ),
    );
    await inTenant((tx) =>
      recordPayment(tx, { propertyId, bookingId: made.id, amount: 500_000, method: "cash" }, ctx),
    );
    const detail = await inTenant((tx) => getBookingDetail(tx, propertyId, made.id));
    expect(detail?.totals).toMatchObject({ paid: 500_000, balance: 0, paymentState: "paid" });
  });

  it("auto-assigns every No room line it can", async () => {
    const result = await inTenant((tx) =>
      autoAssign(tx, { propertyId, from: D(9), to: D(13) }, ctx),
    );
    expect(result.assigned).toHaveLength(2);
    expect(new Set(result.assigned.map((a) => a.roomId)).size).toBe(2);
  });

  it("builds the board with grouped rooms, prices, chips and tones", async () => {
    const board = await inTenant((tx) => getBoard(tx, propertyId, TODAY, 14));
    expect(board.roomTypes.map((t) => [t.name, t.rooms.length, t.days.length])).toEqual([
      ["Deluxe", 2, 14],
      ["Suite", 1, 14],
    ]);
    expect(board.roomTypes[0]!.days[0]!.price).toBe(500_000);
    const deposit = board.chips.find((c) => c.checkIn === D(10));
    expect(deposit).toMatchObject({ guestName: "Karim Ahmed", source: "phone" });
    const walkIn = board.chips.find((c) => c.status === "checked_in");
    expect(walkIn?.tone).toBe("payment_due");
  });

  it("lists bookings with search and appends live events", async () => {
    const list = await inTenant((tx) => listBookings(tx, propertyId, { q: "karim", pageSize: 5 }));
    expect(list.total).toBeGreaterThan(5);
    expect(list.items).toHaveLength(5);
    const events = await inTenant((tx) => readPropertyEvents(tx, propertyId, 0, 500));
    expect(events.map((e) => e.topic)).toEqual(
      expect.arrayContaining([
        "booking.created",
        "booking.moved",
        "booking.cancelled",
        "booking.paid",
        "booking.assigned",
      ]),
    );
  });
});
