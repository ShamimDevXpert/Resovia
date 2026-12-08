import { randomUUID } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  CashboxError,
  closeCashboxSession,
  getCashboxToday,
  handoverToFrontDesk,
  listCashApprovers,
  listCashMovements,
  listClosedDays,
  openCashboxSession,
  postCashboxEntry,
  recordCashMovement,
  requireOpenCashboxSession,
  reverseCashboxEntry,
  setApprovalPin,
  setupCashboxes,
  verifyApprovalPin,
} from "../src/cashbox/index";
import { createDb } from "../src/client";
import * as s from "../src/schema/index";
import { withTenant } from "../src/with-tenant";
import { TEST_APP_URL, TEST_OWNER_URL } from "./env";

const app = createDb(TEST_APP_URL);
const owner = createDb(TEST_OWNER_URL);

const T = randomUUID();
const OTHER = randomUUID();
const DESK = `desk-${T}`;
const MANAGER = `mgr-${T}`;
const WAITER = `waiter-${T}`;
const actor = { tenantId: T, userId: DESK };
let propertyId = "";
let frontDeskId = "";
let restaurantId = "";

const tk = (n: number) => n * 100;
const inTenant = <R>(fn: Parameters<typeof withTenant<R>>[1], userId = DESK) =>
  withTenant({ tenantId: T, userId, propertyId }, fn, app.db);

const expectCode = async (promise: Promise<unknown>, code: string) => {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(CashboxError);
  expect((err as CashboxError).code).toBe(code);
  return err as CashboxError;
};
/** verifyApprovalPin returns its refusal after the attempt is saved; turn it into a throw. */
const verify = (approverUserId: string, pin: string) =>
  inTenant((tx) => verifyApprovalPin(tx, { propertyId, approverUserId, pin })).then((refused) => {
    if (refused) throw refused;
  });
const expectPgError = async (promise: Promise<unknown>) => {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeTruthy();
  return err as Error;
};

beforeAll(async () => {
  const db = owner.db;
  await db.insert(s.plans).values({ code: "ultra", name: "Ultra" }).onConflictDoNothing();
  for (const id of [T, OTHER])
    await db.insert(s.tenants).values({ id, name: "Cash", slug: `cash-${id}` });
  const [p] = await db
    .insert(s.properties)
    .values({ tenantId: T, type: "resort", name: "Azure", slug: "main" })
    .returning();
  propertyId = p!.id;
  await db.insert(s.outlets).values({ tenantId: T, propertyId, name: "Ocean Table" });
  const roleIds = new Map(
    (await db.select().from(s.roles).where(isNull(s.roles.tenantId))).map((r) => [r.key, r.id]),
  );
  for (const [id, role] of [
    [DESK, "front_desk"],
    [MANAGER, "manager"],
    [WAITER, "waiter"],
  ] as const) {
    await db.insert(s.user).values({ id, name: id.split("-")[0]!, email: `${id}@t.test` });
    await db.insert(s.memberships).values({ tenantId: T, userId: id, roleId: roleIds.get(role)! });
  }
});

afterAll(async () => {
  await owner.db.delete(s.tenants).where(eq(s.tenants.id, T));
  await owner.db.delete(s.tenants).where(eq(s.tenants.id, OTHER));
  await app.close();
  await owner.close();
});

describe("setup", () => {
  it("creates a front desk drawer and one per outlet, once", async () => {
    const first = await inTenant((tx) => setupCashboxes(tx, propertyId, actor));
    expect(first.created).toHaveLength(2);
    const again = await inTenant((tx) => setupCashboxes(tx, propertyId, actor));
    expect(again.created).toHaveLength(0);
    const today = await inTenant((tx) => getCashboxToday(tx, propertyId));
    expect(today.cashboxes.map((b) => b.kind)).toEqual(["front_desk", "restaurant"]);
    frontDeskId = today.cashboxes[0]!.id;
    restaurantId = today.cashboxes[1]!.id;
    expect(today.cashbox?.id).toBe(frontDeskId);
    expect(today.cashbox?.session).toBeNull();
    expect(today.categories.in).toContain("other_services");
  });

  it("refuses a restaurant drawer without an outlet", async () => {
    await expectPgError(
      inTenant((tx) =>
        tx.insert(s.cashboxes).values({ tenantId: T, propertyId, kind: "restaurant", name: "X" }),
      ),
    );
  });
});

describe("opening", () => {
  it("refuses cash before the drawer is open (the payments seam)", async () => {
    await expectCode(
      inTenant((tx) => requireOpenCashboxSession(tx, { propertyId })),
      "cashbox_not_open",
    );
  });

  it("opens with a float, once", async () => {
    const session = await inTenant((tx) =>
      openCashboxSession(tx, { propertyId, cashboxId: frontDeskId, floatPaisa: tk(5000) }, actor),
    );
    expect(session.status).toBe("open");
    await expectCode(
      inTenant((tx) =>
        openCashboxSession(tx, { propertyId, cashboxId: frontDeskId, floatPaisa: 0 }, actor),
      ),
      "already_open",
    );
    await inTenant((tx) =>
      openCashboxSession(tx, { propertyId, cashboxId: restaurantId, floatPaisa: tk(2000) }, actor),
    );
  });

  it("enforces one open session per drawer in the database", async () => {
    await expectPgError(
      inTenant((tx) =>
        tx.insert(s.cashboxSessions).values({
          tenantId: T,
          propertyId,
          cashboxId: frontDeskId,
          businessDate: "2026-01-01",
          openingFloatPaisa: 0,
          openedBy: DESK,
        }),
      ),
    );
  });

  it("refuses a negative float", async () => {
    await expectCode(
      inTenant((tx) =>
        openCashboxSession(tx, { propertyId, cashboxId: frontDeskId, floatPaisa: -1 }, actor),
      ),
      "invalid_request",
    );
  });
});

describe("movements", () => {
  let paymentEntryId = "";
  let otherServicesId = "";

  it("takes a payment through the seam", async () => {
    const paymentId = randomUUID();
    const res = await inTenant(async (tx) => {
      const { sessionId } = await requireOpenCashboxSession(tx, { propertyId });
      return postCashboxEntry(
        tx,
        {
          sessionId,
          direction: "in",
          category: "room_payment",
          amountPaisa: tk(18200),
          sourceType: "payment",
          sourceId: paymentId,
        },
        actor,
      );
    });
    paymentEntryId = res.entryId;
  });

  it("records manual cash in and out by category", async () => {
    otherServicesId = (
      await inTenant((tx) =>
        recordCashMovement(
          tx,
          {
            propertyId,
            cashboxId: frontDeskId,
            direction: "in",
            category: "other_services",
            amountPaisa: tk(2500),
            note: "Airport pickup",
          },
          actor,
        ),
      )
    ).entryId;
    for (const [category, amount] of [
      ["petty_expense", 850],
      ["owner_withdrawal", 500],
    ] as const) {
      await inTenant((tx) =>
        recordCashMovement(
          tx,
          {
            propertyId,
            cashboxId: frontDeskId,
            direction: "out",
            category,
            amountPaisa: tk(amount),
          },
          actor,
        ),
      );
    }
    const today = await inTenant((tx) => getCashboxToday(tx, propertyId));
    expect(today.totals).toMatchObject({
      floatPaisa: tk(5000),
      cashInPaisa: tk(20700),
      cashOutPaisa: tk(1350),
      expectedPaisa: tk(24350),
    });
    expect(today.totals!.cameFrom[0]).toEqual({ category: "room_payment", amountPaisa: tk(18200) });
    expect(today.movements).toHaveLength(4);
    expect(today.cashOnPropertyPaisa).toBe(tk(24350 + 2000));
  });

  it("refuses system categories and wrong sides by hand", async () => {
    for (const [direction, category] of [
      ["in", "room_payment"],
      ["out", "refund"],
      ["in", "petty_expense"],
      ["in", "restaurant_sales"],
      ["in", "nonsense"],
    ] as const) {
      await expectCode(
        inTenant((tx) =>
          recordCashMovement(
            tx,
            { propertyId, cashboxId: frontDeskId, direction, category, amountPaisa: 100 },
            actor,
          ),
        ),
        "invalid_request",
      );
    }
  });

  it("refuses paying out more than the drawer holds", async () => {
    const err = await expectCode(
      inTenant((tx) =>
        recordCashMovement(
          tx,
          {
            propertyId,
            cashboxId: frontDeskId,
            direction: "out",
            category: "bank_deposit",
            amountPaisa: tk(24351),
          },
          actor,
        ),
      ),
      "insufficient_cash",
    );
    expect(err.details).toEqual({ expectedPaisa: tk(24350) });
  });

  it("keeps the ledger append-only for the app role", async () => {
    await expectPgError(
      inTenant((tx) =>
        tx
          .update(s.cashboxEntries)
          .set({ amountPaisa: 1 })
          .where(eq(s.cashboxEntries.id, otherServicesId)),
      ),
    );
    await expectPgError(
      inTenant((tx) => tx.delete(s.cashboxEntries).where(eq(s.cashboxEntries.id, otherServicesId))),
    );
    await expectPgError(
      inTenant((tx) =>
        tx.delete(s.cashboxSessions).where(eq(s.cashboxSessions.propertyId, propertyId)),
      ),
    );
  });

  it("refuses a hand-written entry on the wrong side in the database", async () => {
    await expectPgError(
      inTenant(async (tx) => {
        const { sessionId } = await requireOpenCashboxSession(tx, { propertyId });
        await tx.insert(s.cashboxEntries).values({
          tenantId: T,
          propertyId,
          cashboxId: frontDeskId,
          sessionId,
          direction: "out",
          category: "other_services",
          amountPaisa: 100,
          createdBy: DESK,
        });
      }),
    );
  });

  it("reverses an entry once, netting its category", async () => {
    const { reversalIds } = await inTenant((tx) =>
      reverseCashboxEntry(tx, { propertyId, entryId: otherServicesId, note: "Typed twice" }, actor),
    );
    expect(reversalIds).toHaveLength(1);
    await expectCode(
      inTenant((tx) =>
        reverseCashboxEntry(tx, { propertyId, entryId: otherServicesId, note: "again" }, actor),
      ),
      "already_reversed",
    );
    await expectCode(
      inTenant((tx) =>
        reverseCashboxEntry(tx, { propertyId, entryId: reversalIds[0]!, note: "x" }, actor),
      ),
      "not_reversible",
    );
    const today = await inTenant((tx) => getCashboxToday(tx, propertyId));
    expect(today.totals!.cashInPaisa).toBe(tk(18200));
    expect(today.totals!.cameFrom.map((c) => c.category)).toEqual(["room_payment"]);
    const original = today.movements.find((m) => m.id === otherServicesId)!;
    expect(original.reversedBy).toBe(reversalIds[0]);
  });

  it("needs a note to reverse and refuses payment entries", async () => {
    await expectCode(
      inTenant((tx) =>
        reverseCashboxEntry(tx, { propertyId, entryId: paymentEntryId, note: " " }, actor),
      ),
      "invalid_request",
    );
    await expectCode(
      inTenant((tx) =>
        reverseCashboxEntry(tx, { propertyId, entryId: paymentEntryId, note: "wrong" }, actor),
      ),
      "not_reversible",
    );
  });
});

describe("handover", () => {
  let handoverOut = "";

  it("moves restaurant cash to the front desk as two linked entries", async () => {
    await inTenant((tx) =>
      recordCashMovement(
        tx,
        {
          propertyId,
          cashboxId: restaurantId,
          direction: "in",
          category: "restaurant_sales",
          amountPaisa: tk(9000),
        },
        actor,
      ),
    );
    const res = await inTenant((tx) =>
      handoverToFrontDesk(
        tx,
        { propertyId, cashboxId: restaurantId, amountPaisa: tk(5000), note: "Lunch" },
        actor,
      ),
    );
    handoverOut = res.outEntryId;
    const legs = await inTenant((tx) =>
      tx.select().from(s.cashboxEntries).where(eq(s.cashboxEntries.handoverId, res.handoverId)),
    );
    expect(legs.map((l) => [l.cashboxId, l.direction, l.category]).sort()).toEqual(
      [
        [frontDeskId, "in", "handover_in"],
        [restaurantId, "out", "handover_out"],
      ].sort(),
    );
    const today = await inTenant((tx) => getCashboxToday(tx, propertyId, restaurantId));
    expect(today.totals!.expectedPaisa).toBe(tk(2000 + 9000 - 5000));
    // Property total is unchanged by a handover.
    expect(today.cashOnPropertyPaisa).toBe(tk(5000 + 18200 - 1350) + tk(2000 + 9000));
  });

  it("refuses handing over more than the outlet holds, and from the front desk", async () => {
    await expectCode(
      inTenant((tx) =>
        handoverToFrontDesk(
          tx,
          { propertyId, cashboxId: restaurantId, amountPaisa: tk(6001) },
          actor,
        ),
      ),
      "insufficient_cash",
    );
    await expectCode(
      inTenant((tx) =>
        handoverToFrontDesk(tx, { propertyId, cashboxId: frontDeskId, amountPaisa: 100 }, actor),
      ),
      "invalid_request",
    );
  });

  it("rolls back both legs together when the front desk side fails", async () => {
    const before = await inTenant((tx) => tx.select().from(s.cashboxEntries));
    await expectPgError(
      inTenant(async (tx) => {
        await handoverToFrontDesk(
          tx,
          { propertyId, cashboxId: restaurantId, amountPaisa: tk(10) },
          actor,
        );
        throw new Error("boom after both legs");
      }),
    );
    const after = await inTenant((tx) => tx.select().from(s.cashboxEntries));
    expect(after).toHaveLength(before.length);
  });

  it("reverses both legs of a handover", async () => {
    const { reversalIds } = await inTenant((tx) =>
      reverseCashboxEntry(tx, { propertyId, entryId: handoverOut, note: "Wrong amount" }, actor),
    );
    expect(reversalIds).toHaveLength(2);
    const today = await inTenant((tx) => getCashboxToday(tx, propertyId, restaurantId));
    expect(today.totals!.expectedPaisa).toBe(tk(11000));
  });
});

describe("approval PINs", () => {
  it("lists managers as approvers, not front desk or waiters", async () => {
    const list = await inTenant((tx) => listCashApprovers(tx, propertyId));
    expect(list.map((a) => a.userId)).toEqual([MANAGER]);
    expect(list[0]!.hasPin).toBe(false);
  });

  it("sets and checks a PIN, and locks after five wrong tries", async () => {
    await expectCode(
      inTenant((tx) => setApprovalPin(tx, "12", { tenantId: T, userId: MANAGER }), MANAGER),
      "invalid_request",
    );
    await inTenant((tx) => setApprovalPin(tx, "4321", { tenantId: T, userId: MANAGER }), MANAGER);
    await verify(MANAGER, "4321");
    await expectCode(verify(DESK, "4321"), "not_approver");
    for (let i = 0; i < 4; i++) {
      const err = await expectCode(verify(MANAGER, "0000"), "pin_invalid");
      expect(err.details).toEqual({ attemptsLeft: 4 - i });
    }
    await expectCode(verify(MANAGER, "0000"), "pin_invalid");
    await expectCode(verify(MANAGER, "4321"), "pin_locked");
    // Resetting the PIN clears the lock.
    await inTenant((tx) => setApprovalPin(tx, "4321", { tenantId: T, userId: MANAGER }), MANAGER);
    await verify(MANAGER, "4321");
  });
});

describe("closing", () => {
  it("closes with a small variance without approval", async () => {
    // Restaurant expects ৳11,000; count ৳10,800 (short ৳200, under the ৳500 limit).
    const { check } = await inTenant((tx) =>
      closeCashboxSession(
        tx,
        { propertyId, cashboxId: restaurantId, denominations: { "1000": 10, "500": 1, "100": 3 } },
        actor,
      ),
    );
    expect(check).toMatchObject({
      expectedPaisa: tk(11000),
      countedPaisa: tk(10800),
      variancePaisa: tk(-200),
      needsApproval: false,
    });
  });

  it("refuses entries and changes on a closed day", async () => {
    const [closed] = await inTenant((tx) =>
      tx
        .select()
        .from(s.cashboxSessions)
        .where(
          and(
            eq(s.cashboxSessions.cashboxId, restaurantId),
            eq(s.cashboxSessions.status, "closed"),
          ),
        ),
    );
    await expectCode(
      inTenant((tx) =>
        postCashboxEntry(
          tx,
          { sessionId: closed!.id, direction: "in", category: "other_in", amountPaisa: 100 },
          actor,
        ),
      ),
      "session_closed",
    );
    await expectPgError(
      inTenant((tx) =>
        tx.insert(s.cashboxEntries).values({
          tenantId: T,
          propertyId,
          cashboxId: restaurantId,
          sessionId: closed!.id,
          direction: "in",
          category: "other_in",
          amountPaisa: 100,
          createdBy: DESK,
        }),
      ),
    );
    await expectPgError(
      inTenant((tx) =>
        tx
          .update(s.cashboxSessions)
          .set({ closeNote: "edited" })
          .where(eq(s.cashboxSessions.id, closed!.id)),
      ),
    );
  });

  it("needs a manager PIN and a note when the variance is over the limit", async () => {
    // Front desk expects ৳5,000 + 18,200 − 1,350 = ৳21,850; count ৳21,000 (short ৳850).
    const count = { "1000": 21 } as const;
    const err = await expectCode(
      inTenant((tx) =>
        closeCashboxSession(
          tx,
          { propertyId, cashboxId: frontDeskId, denominations: count },
          actor,
        ),
      ),
      "approval_required",
    );
    expect(err.details).toMatchObject({ variancePaisa: tk(-850), limitPaisa: tk(500) });
    await expectCode(
      inTenant((tx) =>
        closeCashboxSession(
          tx,
          { propertyId, cashboxId: frontDeskId, denominations: count, approvedBy: MANAGER },
          actor,
        ),
      ),
      "approval_required",
    );
    const { session } = await inTenant((tx) =>
      closeCashboxSession(
        tx,
        {
          propertyId,
          cashboxId: frontDeskId,
          denominations: count,
          approvedBy: MANAGER,
          note: "Change given from own pocket, see register",
        },
        actor,
      ),
    );
    expect(session).toMatchObject({
      status: "closed",
      expectedPaisa: tk(21850),
      countedPaisa: tk(21000),
      variancePaisa: tk(-850),
      approvedBy: MANAGER,
      denominations: { "1000": 21 },
    });
  });

  it("refuses closing a drawer that is not open", async () => {
    await expectCode(
      inTenant((tx) =>
        closeCashboxSession(tx, { propertyId, cashboxId: frontDeskId, denominations: {} }, actor),
      ),
      "cashbox_not_open",
    );
  });

  it("lists closed days with counted vs expected and variance", async () => {
    const res = await inTenant((tx) => listClosedDays(tx, propertyId));
    expect(res.total).toBe(2);
    expect(res.totalVariancePaisa).toBe(tk(-1050));
    const fd = res.items.find((d) => d.cashboxId === frontDeskId)!;
    expect(fd).toMatchObject({ closedBy: "desk", approvedBy: "mgr", variancePaisa: tk(-850) });
    const only = await inTenant((tx) =>
      listClosedDays(tx, propertyId, { cashboxId: restaurantId }),
    );
    expect(only.items).toHaveLength(1);
  });

  it("suggests the last counted cash as the next float", async () => {
    const today = await inTenant((tx) => getCashboxToday(tx, propertyId));
    expect(today.cashbox?.session).toBeNull();
    expect(today.lastCountedPaisa).toBe(tk(21000));
    expect(today.cashOnPropertyPaisa).toBe(0);
  });
});

describe("movement history", () => {
  it("filters by drawer, direction and category", async () => {
    const all = await inTenant((tx) => listCashMovements(tx, propertyId));
    expect(all.total).toBeGreaterThanOrEqual(10);
    const fdOut = await inTenant((tx) =>
      listCashMovements(tx, propertyId, { cashboxId: frontDeskId, direction: "out" }),
    );
    expect(fdOut.items.every((m) => m.cashboxId === frontDeskId && m.direction === "out")).toBe(
      true,
    );
    const pickups = await inTenant((tx) =>
      listCashMovements(tx, propertyId, { category: "other_services", q: "airport" }),
    );
    expect(pickups.items).toHaveLength(1);
    const paged = await inTenant((tx) =>
      listCashMovements(tx, propertyId, { pageSize: 3, page: 2 }),
    );
    expect(paged.items).toHaveLength(3);
  });
});

describe("tenant isolation", () => {
  it("shows another tenant no drawers, sessions or entries", async () => {
    const seen = await withTenant(
      { tenantId: OTHER, userId: "x" },
      async (tx) => ({
        boxes: await tx.select().from(s.cashboxes),
        sessions: await tx.select().from(s.cashboxSessions),
        entries: await tx.select().from(s.cashboxEntries),
        pins: await tx.select().from(s.approvalPins),
      }),
      app.db,
    );
    expect(seen).toEqual({ boxes: [], sessions: [], entries: [], pins: [] });
  });

  it("refuses writing rows for another tenant", async () => {
    await expectPgError(
      withTenant(
        { tenantId: OTHER, userId: "x" },
        (tx) =>
          tx.insert(s.cashboxes).values({ tenantId: T, propertyId, kind: "front_desk", name: "X" }),
        app.db,
      ),
    );
  });

  it("has RLS forced on every cashbox table", async () => {
    const rows = await owner.db.execute<{ relname: string; f: boolean; e: boolean }>(
      sql`select relname, relforcerowsecurity f, relrowsecurity e from pg_class where relname in ('cashboxes','cashbox_sessions','cashbox_entries','approval_pins')`,
    );
    expect(rows.rows).toHaveLength(4);
    for (const r of rows.rows) expect(r.f && r.e).toBe(true);
  });
});
