import { randomUUID } from "node:crypto";
import { addDays } from "@resovia/core/rates";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BookingError, businessDate, createBooking, type NewBooking } from "../src/bookings/index";
import { closeCashboxSession, openCashboxSession, setupCashboxes } from "../src/cashbox/writes";
import { createDb } from "../src/client";
import {
  addFolioCharge,
  checkIn,
  checkOut,
  getFolio,
  getInvoice,
  getReceipt,
  listDue,
  listPayments,
  recordFolioPayment,
  refundFolioPayment,
  reverseFolioLine,
  setBillTo,
} from "../src/folios/index";
import * as s from "../src/schema/index";
import { withTenant } from "../src/with-tenant";
import { TEST_APP_URL, TEST_OWNER_URL } from "./env";

const app = createDb(TEST_APP_URL);
const owner = createDb(TEST_OWNER_URL);

const T = randomUUID();
const OTHER = randomUUID();
const USER = "user-desk";
const TODAY = businessDate("Asia/Dhaka");
const D = (n: number) => addDays(TODAY, n);
/** A wall-clock time in Dhaka (UTC+6) on a given date. */
const at = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00+06:00`);
let propertyId = "";
let cashboxId = "";
let deluxe = "";
const roomIds: Record<string, string> = {};

const ctx = (now?: Date) => ({ tenantId: T, userId: USER, now });
const inTenant = <R>(fn: Parameters<typeof withTenant<R>>[1], tenantId = T) =>
  withTenant({ tenantId, userId: USER, propertyId }, fn, app.db);

const newBooking = (over: Partial<NewBooking> = {}): NewBooking => ({
  propertyId,
  guest: { fullName: "Nusrat Jahan", phone: "+8801711000001" },
  source: "phone",
  rooms: [{ roomTypeId: deluxe, roomId: null, checkIn: TODAY, checkOut: D(2) }],
  ...over,
});

const expectCode = async (promise: Promise<unknown>, code: string) => {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(BookingError);
  expect((err as BookingError).code).toBe(code);
};

const version = async (bookingId: string) =>
  (await inTenant((tx) => tx.select().from(s.bookings).where(eq(s.bookings.id, bookingId))))[0]!
    .version;

const ID = { kind: "nid" as const, number: "1990123456789" };
// ৳5,000 a night: SC ৳500, VAT ৳825 → ৳6,325 a night.
const NIGHT = 632_500;

beforeAll(async () => {
  const db = owner.db;
  await db.insert(s.plans).values({ code: "ultra", name: "Ultra" }).onConflictDoNothing();
  await db.insert(s.tenants).values({ id: T, name: "Folio", slug: `folio-${T}` });
  await db.insert(s.tenants).values({ id: OTHER, name: "Other", slug: `folio-${OTHER}` });
  const [p] = await db
    .insert(s.properties)
    .values({ tenantId: T, type: "hotel", name: "Lake View", slug: "main" })
    .returning();
  propertyId = p!.id;
  const [type] = await db
    .insert(s.roomTypes)
    .values({ tenantId: T, propertyId, code: "DLX", name: "Deluxe", baseRatePaisa: 500_000 })
    .returning();
  deluxe = type!.id;
  for (const number of ["101", "102", "103", "104", "105", "106"]) {
    const [room] = await db
      .insert(s.rooms)
      .values({ tenantId: T, propertyId, roomTypeId: deluxe, number, floor: 1 })
      .returning();
    roomIds[number] = room!.id;
  }
  await db.update(s.rooms).set({ status: "vacant_dirty" }).where(eq(s.rooms.id, roomIds["102"]!));
});

afterAll(async () => {
  await app.close();
  await owner.close();
});

describe("check-in", () => {
  it("posts each night with service charge and VAT, stores the ID and occupies the room", async () => {
    const b = await inTenant((tx) => createBooking(tx, newBooking(), ctx()));
    const done = await inTenant(async (tx) =>
      checkIn(
        tx,
        {
          propertyId,
          bookingId: b.id,
          expectedVersion: b.version,
          rooms: [
            {
              lineId: (
                await tx.select().from(s.bookingRooms).where(eq(s.bookingRooms.bookingId, b.id))
              )[0]!.id,
              roomId: roomIds["101"]!,
            },
          ],
          idDocument: ID,
        },
        ctx(at(TODAY, "15:00")),
      ),
    );
    expect(done.totals).toMatchObject({
      subtotal: 1_000_000,
      serviceCharge: 100_000,
      vat: 165_000,
      total: 2 * NIGHT,
      balance: 2 * NIGHT,
    });
    expect(done.earlyFee).toBe(0);
    const [room] = await inTenant((tx) =>
      tx.select().from(s.rooms).where(eq(s.rooms.id, roomIds["101"]!)),
    );
    expect(room!.status).toBe("occupied");
    const [guest] = await inTenant((tx) =>
      tx
        .select()
        .from(s.guests)
        .where(sql`full_name = 'Nusrat Jahan'`)
        .limit(1),
    );
    expect(guest).toMatchObject({ idKind: "nid", idNumber: "1990123456789" });
    const folio = await inTenant((tx) => getFolio(tx, propertyId, b.id));
    expect(folio.lines.map((l) => l.serviceDate)).toEqual([TODAY, D(1)]);
  });

  it("refuses a dirty room unless a manager overrides", async () => {
    const b = await inTenant((tx) => createBooking(tx, newBooking(), ctx()));
    const lineId = (
      await inTenant((tx) =>
        tx.select().from(s.bookingRooms).where(eq(s.bookingRooms.bookingId, b.id)),
      )
    )[0]!.id;
    const input = {
      propertyId,
      bookingId: b.id,
      expectedVersion: b.version,
      rooms: [{ lineId, roomId: roomIds["102"]! }],
      idDocument: ID,
    };
    await expectCode(
      inTenant((tx) => checkIn(tx, input, ctx(at(TODAY, "15:00")))),
      "room_not_ready",
    );
    const done = await inTenant((tx) =>
      checkIn(tx, { ...input, managerOverride: true }, ctx(at(TODAY, "15:00"))),
    );
    expect(done.version).toBeGreaterThan(b.version);
  });

  it("charges the early check-in fee (50% of the first night) before 14:00, and a manager can waive it", async () => {
    const b = await inTenant((tx) =>
      createBooking(
        tx,
        newBooking({
          rooms: [{ roomTypeId: deluxe, roomId: roomIds["103"]!, checkIn: TODAY, checkOut: D(1) }],
        }),
        ctx(),
      ),
    );
    const done = await inTenant((tx) =>
      checkIn(
        tx,
        { propertyId, bookingId: b.id, expectedVersion: b.version, idDocument: ID },
        ctx(at(TODAY, "10:30")),
      ),
    );
    expect(done.earlyFee).toBe(250_000);
    // 632 500 + 316 250 = 948 750, rounded to the whole taka.
    expect(done.totals.total).toBe(948_800);
    expect(done.totals.rounding).toBe(50);

    const c = await inTenant((tx) =>
      createBooking(
        tx,
        newBooking({
          rooms: [{ roomTypeId: deluxe, roomId: roomIds["104"]!, checkIn: TODAY, checkOut: D(1) }],
        }),
        ctx(),
      ),
    );
    await expectCode(
      inTenant((tx) =>
        checkIn(
          tx,
          {
            propertyId,
            bookingId: c.id,
            expectedVersion: c.version,
            idDocument: ID,
            earlyFee: { apply: false },
          },
          ctx(at(TODAY, "10:30")),
        ),
      ),
      "forbidden",
    );
    const waived = await inTenant((tx) =>
      checkIn(
        tx,
        {
          propertyId,
          bookingId: c.id,
          expectedVersion: c.version,
          idDocument: ID,
          earlyFee: { apply: false },
          managerOverride: true,
        },
        ctx(at(TODAY, "10:30")),
      ),
    );
    expect(waived.earlyFee).toBe(0);
  });

  it("cash at check-in needs an open cashbox; other methods do not", async () => {
    const b = await inTenant((tx) =>
      createBooking(
        tx,
        newBooking({
          rooms: [{ roomTypeId: deluxe, roomId: roomIds["105"]!, checkIn: TODAY, checkOut: D(1) }],
        }),
        ctx(),
      ),
    );
    const input = {
      propertyId,
      bookingId: b.id,
      expectedVersion: b.version,
      idDocument: ID,
      payment: { method: "cash" as const, amount: 100_000 },
    };
    await expectCode(
      inTenant((tx) => checkIn(tx, input, ctx(at(TODAY, "15:00")))),
      "cashbox_closed",
    );
    const done = await inTenant((tx) =>
      checkIn(
        tx,
        { ...input, payment: { method: "bkash", amount: 100_000, reference: "TRX1" } },
        ctx(at(TODAY, "15:00")),
      ),
    );
    expect(done.totals.paid).toBe(100_000);
    expect(done.paymentId).toBeTruthy();
  });

  it("refuses an invalid ID number", async () => {
    const b = await inTenant((tx) =>
      createBooking(
        tx,
        newBooking({
          rooms: [{ roomTypeId: deluxe, roomId: roomIds["106"]!, checkIn: TODAY, checkOut: D(1) }],
        }),
        ctx(),
      ),
    );
    await expectCode(
      inTenant((tx) =>
        checkIn(
          tx,
          {
            propertyId,
            bookingId: b.id,
            expectedVersion: b.version,
            idDocument: { kind: "nid", number: "x" },
          },
          ctx(at(TODAY, "15:00")),
        ),
      ),
      "invalid_request",
    );
  });
});

describe("payments, refunds and the cashbox seam", () => {
  let bookingId = "";
  let cashId = "";
  it("cash goes into the open drawer with sequential receipts", async () => {
    const rows = await inTenant((tx) =>
      tx.select().from(s.bookings).where(eq(s.bookings.status, "checked_in")),
    );
    bookingId = rows[0]!.id;
    const drawer = await inTenant(async (tx) => {
      await setupCashboxes(tx, propertyId, ctx());
      const [box] = await tx.select().from(s.cashboxes).where(eq(s.cashboxes.kind, "front_desk"));
      cashboxId = box!.id;
      const session = await openCashboxSession(
        tx,
        { propertyId, cashboxId, floatPaisa: 500_000 },
        ctx(),
      );
      return { sessionId: session.id };
    });
    const a = await inTenant((tx) =>
      recordFolioPayment(tx, { propertyId, bookingId, method: "cash", amount: 200_000 }, ctx()),
    );
    const b = await inTenant((tx) =>
      recordFolioPayment(
        tx,
        { propertyId, bookingId, method: "card", amount: 50_000, reference: "4242" },
        ctx(),
      ),
    );
    cashId = a.id;
    expect(a.cashboxSessionId).toBe(drawer.sessionId);
    expect(b.cashboxSessionId).toBeNull();
    expect(Number(b.receiptNo!.slice(3))).toBe(Number(a.receiptNo!.slice(3)) + 1);
    const [entry] = await inTenant((tx) =>
      tx.select().from(s.cashboxEntries).where(eq(s.cashboxEntries.sourceId, a.id)),
    );
    expect(entry).toMatchObject({
      direction: "in",
      category: "room_payment",
      amountPaisa: 200_000,
    });
  });

  it("refund is a negative row against the payment; over-refund is refused", async () => {
    const r = await inTenant((tx) =>
      refundFolioPayment(
        tx,
        { propertyId, paymentId: cashId, amount: 50_000, reason: "Guest changed plan" },
        ctx(),
      ),
    );
    expect(r).toMatchObject({ amountPaisa: -50_000, reversesId: cashId, method: "cash" });
    await expectCode(
      inTenant((tx) =>
        refundFolioPayment(
          tx,
          { propertyId, paymentId: cashId, amount: 150_001, reason: "Too much" },
          ctx(),
        ),
      ),
      "not_refundable",
    );
    await expectCode(
      inTenant((tx) =>
        refundFolioPayment(tx, { propertyId, paymentId: r.id, reason: "Refund of refund" }, ctx()),
      ),
      "not_refundable",
    );
    const [out] = await inTenant((tx) =>
      tx.select().from(s.cashboxEntries).where(eq(s.cashboxEntries.sourceId, r.id)),
    );
    expect(out).toMatchObject({ direction: "out", category: "refund", amountPaisa: 50_000 });
    const receipt = await inTenant((tx) => getReceipt(tx, propertyId, r.id));
    expect(receipt).toMatchObject({ refund: true, amount: -50_000, reason: "Guest changed plan" });
  });

  it("a cash refund with the drawer closed is refused", async () => {
    await owner.db.update(s.properties).set({ cashVarianceLimitPaisa: 100_000_000 });
    await inTenant((tx) =>
      closeCashboxSession(
        tx,
        { propertyId, cashboxId, denominations: {}, note: "Test close" },
        ctx(),
      ),
    );
    await expectCode(
      inTenant((tx) =>
        refundFolioPayment(
          tx,
          { propertyId, paymentId: cashId, amount: 1_000, reason: "Change" },
          ctx(),
        ),
      ),
      "cashbox_closed",
    );
  });

  it("lists with filters and totals", async () => {
    const refunds = await inTenant((tx) => listPayments(tx, propertyId, { kind: "refund" }));
    expect(refunds.rows.every((r) => r.amount < 0)).toBe(true);
    expect(refunds.refunded).toBe(50_000);
    const card = await inTenant((tx) => listPayments(tx, propertyId, { methods: ["card"] }));
    expect(card.rows.map((r) => r.reference)).toEqual(["4242"]);
    const byReceipt = await inTenant((tx) =>
      listPayments(tx, propertyId, { q: card.rows[0]!.receiptNo }),
    );
    expect(byReceipt.total).toBe(1);
  });
});

describe("folio charges and reversals", () => {
  it("an extra is taxed; its reversal nets to zero and cannot repeat", async () => {
    const [b] = await inTenant((tx) =>
      tx.select().from(s.bookings).where(eq(s.bookings.status, "checked_in")).limit(1),
    );
    const before = (await inTenant((tx) => getFolio(tx, propertyId, b!.id))).totals.total;
    const line = await inTenant((tx) =>
      addFolioCharge(
        tx,
        {
          propertyId,
          bookingId: b!.id,
          kind: "extra",
          description: "Airport pickup",
          amount: 150_000,
        },
        ctx(),
      ),
    );
    expect(line.totalPaisa).toBe(189_750); // 150 000 + 15 000 + 24 750
    await inTenant((tx) =>
      reverseFolioLine(
        tx,
        { propertyId, bookingId: b!.id, lineId: line.id, reason: "Not taken" },
        ctx(),
      ),
    );
    const after = await inTenant((tx) => getFolio(tx, propertyId, b!.id));
    expect(after.totals.total).toBe(before);
    expect(after.lines.find((l) => l.id === line.id)?.reversed).toBe(true);
    await expectCode(
      inTenant((tx) =>
        reverseFolioLine(
          tx,
          { propertyId, bookingId: b!.id, lineId: line.id, reason: "Again" },
          ctx(),
        ),
      ),
      "already_reversed",
    );
  });
});

describe("check-out", () => {
  const stay = async (roomNumber: string) => {
    const b = await inTenant((tx) =>
      createBooking(
        tx,
        newBooking({
          guest: { fullName: "Rafiq Islam" },
          rooms: [
            { roomTypeId: deluxe, roomId: roomIds[roomNumber]!, checkIn: D(5), checkOut: D(6) },
          ],
        }),
        ctx(),
      ),
    );
    // Check in on the arrival day.
    const done = await inTenant((tx) =>
      checkIn(
        tx,
        { propertyId, bookingId: b.id, expectedVersion: b.version, idDocument: ID },
        ctx(at(D(5), "15:00")),
      ),
    );
    return { id: b.id, version: done.version };
  };

  it("blocks while a balance is due", async () => {
    await owner.db.update(s.rooms).set({ status: "vacant_clean" });
    const b = await stay("106");
    await expectCode(
      inTenant((tx) =>
        checkOut(
          tx,
          { propertyId, bookingId: b.id, expectedVersion: b.version },
          ctx(at(D(6), "11:00")),
        ),
      ),
      "balance_due",
    );
  });

  it("settles when paid, issues a numbered invoice, frees the room for housekeeping", async () => {
    const [b] = await inTenant((tx) =>
      tx
        .select()
        .from(s.bookings)
        .where(eq(s.bookings.status, "checked_in"))
        .orderBy(sql`created_at desc`)
        .limit(1),
    );
    const folio = await inTenant((tx) => getFolio(tx, propertyId, b!.id));
    await inTenant((tx) =>
      recordFolioPayment(
        tx,
        { propertyId, bookingId: b!.id, method: "nagad", amount: folio.totals.balance },
        ctx(),
      ),
    );
    const out = await inTenant(async (tx) =>
      checkOut(
        tx,
        {
          propertyId,
          bookingId: b!.id,
          expectedVersion: await (async () =>
            (await tx.select().from(s.bookings).where(eq(s.bookings.id, b!.id)))[0]!.version)(),
        },
        ctx(at(D(6), "11:00")),
      ),
    );
    expect(out).toMatchObject({ folioStatus: "settled", receivable: 0, lateFee: 0 });
    expect(out.invoiceNumber).toMatch(/^INV-\d{6}$/);
    const invoice = await inTenant((tx) => getInvoice(tx, propertyId, b!.id));
    expect(invoice.issued).toBe(true);
    expect(invoice.view.totals.balance).toBe(0);
    const [room] = await inTenant((tx) =>
      tx.select().from(s.rooms).where(eq(s.rooms.id, roomIds["106"]!)),
    );
    expect(room!.status).toBe("vacant_dirty");
    const events = await inTenant((tx) =>
      tx
        .select()
        .from(s.propertyEvents)
        .where(eq(s.propertyEvents.topic, "housekeeping.task_requested")),
    );
    expect(events.map((e) => e.entityId)).toContain(roomIds["106"]);
    await expectCode(
      inTenant((tx) =>
        addFolioCharge(
          tx,
          { propertyId, bookingId: b!.id, kind: "extra", description: "Late", amount: 100 },
          ctx(),
        ),
      ),
      "folio_closed",
    );
  });

  it("late check-out fee after 12:00; bill to company leaves a receivable", async () => {
    const b = await stay("105");
    await inTenant((tx) =>
      setBillTo(
        tx,
        { propertyId, bookingId: b.id, company: { name: "Delta Traders Ltd", taxId: "BIN-0001" } },
        ctx(),
      ),
    );
    const out = await inTenant((tx) =>
      checkOut(
        tx,
        { propertyId, bookingId: b.id, expectedVersion: b.version },
        ctx(at(D(6), "13:30")),
      ),
    );
    expect(out.lateFee).toBe(250_000);
    expect(out.folioStatus).toBe("billed_to_company");
    expect(out.receivable).toBe(948_800);
    const due = await inTenant((tx) => listDue(tx, propertyId));
    expect(due.find((d) => d.id === b.id)).toMatchObject({ billTo: "Delta Traders Ltd" });
    const invoice = await inTenant((tx) => getInvoice(tx, propertyId, b.id));
    expect(invoice.view.company?.name).toBe("Delta Traders Ltd");
    expect(invoice.view.lines.map((l) => l.kind)).toEqual(["room", "late_check_out"]);
  });

  it("overpayment must be refunded before check-out", async () => {
    const b = await stay("104");
    const folio = await inTenant((tx) => getFolio(tx, propertyId, b.id));
    const p = await inTenant((tx) =>
      recordFolioPayment(
        tx,
        { propertyId, bookingId: b.id, method: "card", amount: folio.totals.balance + 10_000 },
        ctx(),
      ),
    );
    await expectCode(
      inTenant((tx) =>
        checkOut(
          tx,
          { propertyId, bookingId: b.id, expectedVersion: p.version },
          ctx(at(D(6), "11:00")),
        ),
      ),
      "refund_due",
    );
    await version(b.id);
  });
});

describe("ledger guarantees", () => {
  it("the app role cannot update or delete folio lines, payments or invoices", async () => {
    for (const table of ["folio_lines", "payments", "invoices"]) {
      const update = await inTenant((tx) =>
        tx.execute(sql.raw(`update ${table} set tenant_id = tenant_id`)),
      ).then(
        () => "ok",
        (e: { cause?: { message?: string }; message: string }) => e.cause?.message ?? e.message,
      );
      expect(update).toMatch(/permission denied/);
      const del = await inTenant((tx) => tx.execute(sql.raw(`delete from ${table}`))).then(
        () => "ok",
        (e: { cause?: { message?: string }; message: string }) => e.cause?.message ?? e.message,
      );
      expect(del).toMatch(/permission denied/);
    }
  });

  it("another tenant sees no folios, lines, invoices or counters", async () => {
    for (const table of [s.folios, s.folioLines, s.invoices, s.documentCounters]) {
      const rows = await inTenant((tx) => tx.select().from(table), OTHER);
      expect(rows).toEqual([]);
    }
    const mine = await inTenant((tx) => tx.select().from(s.folios));
    expect(mine.length).toBeGreaterThan(0);
  });

  it("the database refuses a line whose total does not add up, and a second reversal", async () => {
    const [line] = await owner.db
      .select()
      .from(s.folioLines)
      .where(sql`reverses_id is not null`)
      .limit(1);
    const bad = await owner.db
      .insert(s.folioLines)
      .values({ ...line!, id: undefined, reversesId: null, totalPaisa: 1 })
      .then(
        () => "ok",
        (e: { cause?: { message?: string } }) => e.cause?.message ?? "",
      );
    expect(bad).toMatch(/folio_lines_total_ck/);
    const dup = await owner.db
      .insert(s.folioLines)
      .values({ ...line!, id: undefined })
      .then(
        () => "ok",
        (e: { cause?: { message?: string } }) => e.cause?.message ?? "",
      );
    expect(dup).toMatch(/folio_lines_reverses_uq/);
  });
});
