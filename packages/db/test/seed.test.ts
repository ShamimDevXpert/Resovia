import { ROLE_KEYS } from "@resovia/core";
import { eq } from "drizzle-orm";
import { addDays, todayIn } from "@resovia/core/rates";
import { afterAll, describe, expect, it } from "vitest";
import { getCashboxToday, listClosedDays } from "../src/cashbox/index";
import { chatInbox, listAutomations, listDeliveries, publicSite } from "../src/communication/index";
import { createDb } from "../src/client";
import * as s from "../src/schema/index";
import { getTaskBoard, listTickets } from "../src/housekeeping/index";
import { getPosBoard } from "../src/restaurant/index";
import { getAttendanceDay, getLeaveOverview, listCorrections } from "../src/staff/index";
import { DEMO_EXTRA_HOUSEKEEPERS } from "../src/seed/housekeeping";
import { DEMO_TENANT_ID, seedDemo } from "../src/seed/index";
import { withTenant } from "../src/with-tenant";
import { TEST_APP_URL, TEST_OWNER_URL } from "./env";

const owner = createDb(TEST_OWNER_URL);
const app = createDb(TEST_APP_URL);
afterAll(async () => {
  await owner.close();
  await app.close();
});

describe("demo seed", () => {
  it("creates Azure Bay Grand Resort on Ultra with Ocean Table and a user per role, and can run twice", async () => {
    await seedDemo(owner.db);
    const result = await seedDemo(owner.db);
    const data = await withTenant(
      { tenantId: DEMO_TENANT_ID },
      async (tx) => ({
        tenants: await tx.select().from(s.tenants),
        sub: await tx.select().from(s.subscriptions),
        outlets: await tx.select().from(s.outlets),
        roles: await tx
          .select({ key: s.roles.key })
          .from(s.memberships)
          .innerJoin(s.roles, eq(s.roles.id, s.memberships.roleId)),
      }),
      app.db,
    );
    expect(data.tenants.map((t) => t.name)).toEqual(["Azure Bay Grand Resort"]);
    expect(data.sub[0]?.planCode).toBe("ultra");
    expect(data.outlets.map((o) => o.name)).toEqual(["Ocean Table"]);
    expect(new Set(data.roles.map((r) => r.key))).toEqual(new Set(ROLE_KEYS));
    expect(result.users).toBe(ROLE_KEYS.length + 1 + DEMO_EXTRA_HOUSEKEEPERS.length);
  });

  it("opens today's drawers with the reference figures and two closed days", async () => {
    const view = await withTenant(
      { tenantId: DEMO_TENANT_ID },
      async (tx) => {
        const [p] = await tx.select().from(s.properties);
        return {
          today: await getCashboxToday(tx, p!.id),
          closed: await listClosedDays(tx, p!.id),
        };
      },
      app.db,
    );
    expect(view.today.totals).toMatchObject({
      floatPaisa: 500_000,
      cashInPaisa: 2_070_000,
      cashOutPaisa: 135_000,
      expectedPaisa: 2_435_000,
    });
    const ocean = view.today.cashboxes.find((b) => b.kind === "restaurant");
    expect(ocean).toMatchObject({ name: "Ocean Table", session: { expectedPaisa: 585_800 } });
    expect(view.today.cashOnPropertyPaisa).toBe(3_020_800);
    expect(view.closed.items.map((d) => d.variancePaisa)).toEqual([-70_000, 0]);
    expect(view.closed.items[0]!.approvedBy).toBe("Nusrat Karim");
  });

  it("seeds a housekeeping morning: arrivals into dirty rooms first, a team at work, a blocked room", async () => {
    const view = await withTenant(
      { tenantId: DEMO_TENANT_ID },
      async (tx) => {
        const [p] = await tx.select().from(s.properties);
        return { board: await getTaskBoard(tx, p!.id), tickets: await listTickets(tx, p!.id) };
      },
      app.db,
    );
    expect(view.board.arrivingNotReady).toEqual(["101", "104"]);
    expect(view.board.tasks.slice(0, 2).map((t) => t.roomNumber)).toEqual(["101", "104"]);
    expect(view.board.summary).toMatchObject({ pending: 3, cleaning: 1, awaitingInspection: 1 });
    expect(view.board.team.map((m) => m.state.kind).sort()).toEqual([
      "cleaning",
      "next",
      "waiting_inspection",
    ]);
    expect(view.tickets.tickets.map((t) => t.number)).toEqual(["MT-0001", "MT-0002"]);
    expect(view.tickets.counts.blockingRooms).toBe(1);
  });

  it("seeds Ocean Table: every table state, room service for 108 and today's POS sales in the drawer", async () => {
    const view = await withTenant(
      { tenantId: DEMO_TENANT_ID },
      async (tx) => {
        const [p] = await tx.select().from(s.properties);
        const [o] = await tx.select().from(s.outlets);
        return {
          board: await getPosBoard(tx, { propertyId: p!.id, outletId: o!.id, hasRooms: true }),
        };
      },
      app.db,
    );
    const states = Object.fromEntries(view.board.tables.map((t) => [t.name, t.state]));
    expect(states).toMatchObject({
      T1: "queued",
      T2: "free",
      T3: "served",
      T6: "preparing",
      T7: "needs_approval",
      T8: "closed",
    });
    expect(view.board.orders.map((o) => o.type).sort()).toEqual([
      "dine_in",
      "dine_in",
      "dine_in",
      "dine_in",
      "room_service",
      "takeaway",
    ]);
    expect(view.board.orders.find((o) => o.type === "room_service")!.room!.number).toBe("108");
    expect(view.board.inHouse.map((r) => r.roomNumber)).toContain("108");
    expect(view.board.menu.length).toBe(4);
  });

  it("seeds Team & HR: Full HR on, a late arrival today, approved leave and pending approvals", async () => {
    const view = await withTenant(
      { tenantId: DEMO_TENANT_ID },
      async (tx) => {
        const [p] = await tx.select().from(s.properties);
        const actor = {
          tenantId: DEMO_TENANT_ID,
          userId: null as unknown as string,
          canApprove: true,
          canPayroll: true,
          isOwner: true,
          fullHrFeature: true,
        };
        return {
          day: await getAttendanceDay(tx, actor, p!.id),
          corrections: await listCorrections(tx, actor, p!.id, { status: "pending" }),
          // Farhan's request starts in a week, which is next year at the end of December.
          leave: await getLeaveOverview(tx, actor, p!.id, {
            year: Number(addDays(todayIn("Asia/Dhaka"), 7).slice(0, 4)),
          }),
        };
      },
      app.db,
    );
    expect(view.day.mode).toBe("full");
    const rahim = view.day.rows.find((r) => r.staff.name === "Rahim Uddin")!;
    expect(rahim.checkIn).toBe("08:12");
    expect(rahim.remarks).toContainEqual(expect.objectContaining({ kind: "late", minutes: 12 }));
    expect(view.day.summary.leave).toBeGreaterThanOrEqual(1);
    expect(view.day.summary.absent).toBeGreaterThanOrEqual(1);
    expect(view.day.summary.notMarked).toBeGreaterThanOrEqual(1);
    expect(view.corrections.length).toBe(1);
    expect(view.leave.counts.pending).toBe(1);
  });

  it("seeds the guest side: a live website, automations, a chat with 108 and a published review", async () => {
    const view = await withTenant(
      { tenantId: DEMO_TENANT_ID },
      async (tx) => {
        const [p] = await tx.select().from(s.properties);
        const [site] = await tx.select().from(s.websites);
        return {
          site,
          pub: await publicSite(tx, p!.id),
          automations: await listAutomations(tx, p!.id),
          inbox: await chatInbox(tx, p!.id, { filter: "unread" }),
          log: await listDeliveries(tx, p!.id),
        };
      },
      app.db,
    );
    expect(view.site).toMatchObject({ subdomain: "azure-bay-grand-resort", isLive: true });
    expect(view.pub.content.offers.map((o) => o.promoCode)).toEqual(["WELCOME1000"]);
    expect(view.pub.reviews.items).toHaveLength(1);
    expect(
      view.automations
        .filter((a) => a.enabled)
        .map((a) => a.event)
        .sort(),
    ).toEqual(["booking_confirmed", "pre_arrival", "review_request"]);
    // The desk replied to the first message; the breakfast question and the Resovia AI demo
    // line (a guest trying to give the assistant orders) are still unread.
    expect(view.inbox.items.map((i) => i.unread)).toEqual([2]);
    expect(view.log.items.map((m) => m.status)).toEqual(["sent"]);
  });

  it("seeds Resovia AI: today's brief and one draft waiting, with nothing done yet", async () => {
    const view = await withTenant(
      { tenantId: DEMO_TENANT_ID },
      async (tx) => ({
        briefs: await tx.select().from(s.aiBriefs),
        drafts: await tx.select().from(s.aiDrafts),
        calls: await tx.select().from(s.aiCalls),
      }),
      app.db,
    );
    expect(view.briefs).toHaveLength(1);
    expect(view.briefs[0]!.numbers.arrivals).not.toBeNull();
    expect(view.drafts.map((d) => [d.kind, d.status, d.resultId])).toEqual([
      ["maintenance_ticket", "pending", null],
    ]);
    expect(view.calls).toHaveLength(0);
  });

  it("gives the demo tenant a paid billing history and adds platform demo tenants", async () => {
    const data = await withTenant(
      { tenantId: DEMO_TENANT_ID },
      async (tx) => ({
        sub: await tx.select().from(s.subscriptions),
        invoices: await tx.select().from(s.billingInvoices),
      }),
      app.db,
    );
    expect(data.sub[0]).toMatchObject({ planCode: "ultra", billedUnits: 18, status: "active" });
    expect(data.sub[0]!.recurringPaisa).toBeGreaterThan(0);
    expect(data.invoices.filter((i) => i.status === "paid")).toHaveLength(2);
    const others = await owner.db.select().from(s.tenants);
    expect(others.filter((t) => t.slug.startsWith("demo-"))).toHaveLength(4);
  });
});
