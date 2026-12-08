import { describe, expect, it } from "vitest";
import {
  arrivingNotReady,
  canFinish,
  checklistProgress,
  compareTickets,
  DEFAULT_CHECKLISTS,
  endBlock,
  HK_TASK_TYPES,
  needsInspection,
  needsStayOver,
  nextBusinessDate,
  nextStatus,
  nextTicketStatus,
  roomStateFor,
  sortByPriority,
  summarize,
  taskDueAt,
  teamNow,
  zonedTimeToUtc,
  type PriorityTask,
  type TeamTask,
} from "./index";

const task = (over: Partial<PriorityTask> & { id: string }): PriorityTask => ({
  status: "pending",
  type: "checkout",
  roomNumber: "101",
  dueAt: "2026-11-10T06:00:00Z",
  guestArriving: false,
  ...over,
});

describe("nextStatus", () => {
  it("walks a checkout task through inspection", () => {
    expect(nextStatus("pending", "assign", "checkout")).toBe("assigned");
    expect(nextStatus("assigned", "start", "checkout")).toBe("cleaning");
    expect(nextStatus("cleaning", "finish", "checkout")).toBe("awaiting_inspection");
    expect(nextStatus("awaiting_inspection", "pass", "checkout")).toBe("ready");
  });
  it("sends a failed inspection back to cleaning", () => {
    expect(nextStatus("awaiting_inspection", "fail", "checkout")).toBe("cleaning");
  });
  it("finishes a stay-over straight to ready", () => {
    expect(nextStatus("cleaning", "finish", "stay_over")).toBe("ready");
    expect(needsInspection("stay_over")).toBe(false);
    expect(needsInspection("touch_up")).toBe(true);
  });
  it("lets anyone start a pending task without assigning first", () => {
    expect(nextStatus("pending", "start", "checkout")).toBe("cleaning");
  });
  it("refuses moves that skip steps or leave a closed task", () => {
    expect(nextStatus("pending", "finish", "checkout")).toBeNull();
    expect(nextStatus("cleaning", "pass", "checkout")).toBeNull();
    expect(nextStatus("ready", "cancel", "checkout")).toBeNull();
    expect(nextStatus("cancelled", "start", "checkout")).toBeNull();
    expect(nextStatus("cleaning", "assign", "checkout")).toBeNull();
    expect(nextStatus("pending", "unassign", "checkout")).toBeNull();
  });
  it("reassigns an assigned task and unassigns to pending", () => {
    expect(nextStatus("assigned", "assign", "checkout")).toBe("assigned");
    expect(nextStatus("assigned", "unassign", "checkout")).toBe("pending");
  });
});

describe("checklist", () => {
  it("needs every item ticked to finish", () => {
    expect(canFinish([{ done: true }, { done: false }])).toBe(false);
    expect(canFinish([{ done: true }, { done: true }])).toBe(true);
    expect(canFinish([])).toBe(true);
  });
  it("counts progress", () => {
    expect(checklistProgress([{ done: true }, { done: false }, { done: true }])).toEqual({
      done: 2,
      total: 3,
    });
  });
  it("has a default list for every task type in both languages", () => {
    for (const type of HK_TASK_TYPES) {
      const list = DEFAULT_CHECKLISTS[type];
      expect(list.items.length).toBeGreaterThan(0);
      for (const item of list.items) {
        expect(item.en).not.toBe("");
        expect(item.bn).not.toBe("");
      }
    }
    expect(DEFAULT_CHECKLISTS.checkout.items).toHaveLength(8);
  });
});

describe("roomStateFor", () => {
  it("marks the room in progress while cleaning", () => {
    expect(roomStateFor("cleaning", "checkout", { status: "vacant_dirty" })).toEqual({
      housekeepingStatus: "in_progress",
      status: null,
    });
  });
  it("keeps a cleaned room unsellable until inspected", () => {
    expect(roomStateFor("awaiting_inspection", "checkout", { status: "vacant_dirty" })).toEqual({
      housekeepingStatus: "clean",
      status: null,
    });
  });
  it("makes a vacant dirty room ready on pass", () => {
    expect(roomStateFor("ready", "checkout", { status: "vacant_dirty" })).toEqual({
      housekeepingStatus: "inspected",
      status: "vacant_clean",
    });
  });
  it("never touches an occupied or out-of-order room's front-desk status", () => {
    expect(roomStateFor("ready", "stay_over", { status: "occupied" }).status).toBeNull();
    expect(roomStateFor("ready", "deep_clean", { status: "out_of_order" }).status).toBeNull();
  });
});

describe("zonedTimeToUtc and taskDueAt", () => {
  it("converts Dhaka wall time (UTC+6) to UTC", () => {
    expect(zonedTimeToUtc("2026-11-10", "14:00", "Asia/Dhaka").toISOString()).toBe(
      "2026-11-10T08:00:00.000Z",
    );
  });
  it("crosses midnight correctly", () => {
    expect(zonedTimeToUtc("2026-11-10", "03:30", "Asia/Dhaka").toISOString()).toBe(
      "2026-11-09T21:30:00.000Z",
    );
  });
  const base = {
    businessDate: "2026-11-10",
    checkInTime: "14:00",
    timeZone: "Asia/Dhaka",
  };
  it("uses the standard time with no arrival", () => {
    const createdAt = new Date("2026-11-10T05:00:00Z");
    expect(
      taskDueAt({ ...base, type: "checkout", createdAt, arrivalToday: false }).toISOString(),
    ).toBe("2026-11-10T05:45:00.000Z");
  });
  it("pulls the due time forward to an arriving guest's check-in", () => {
    const createdAt = new Date("2026-11-10T07:45:00Z"); // 13:45 Dhaka
    expect(
      taskDueAt({ ...base, type: "checkout", createdAt, arrivalToday: true }).toISOString(),
    ).toBe("2026-11-10T08:00:00.000Z");
  });
  it("keeps the standard time when check-in is later or already past", () => {
    const early = new Date("2026-11-10T03:00:00Z");
    expect(
      taskDueAt({ ...base, type: "checkout", createdAt: early, arrivalToday: true }).toISOString(),
    ).toBe("2026-11-10T03:45:00.000Z");
    const late = new Date("2026-11-10T09:00:00Z");
    expect(
      taskDueAt({ ...base, type: "checkout", createdAt: late, arrivalToday: true }).toISOString(),
    ).toBe("2026-11-10T09:45:00.000Z");
  });
});

describe("priority", () => {
  it("puts guest-arriving rooms first, even when due later", () => {
    const sorted = sortByPriority([
      task({ id: "a", roomNumber: "401", dueAt: "2026-11-10T03:00:00Z" }),
      task({ id: "b", roomNumber: "104", dueAt: "2026-11-10T06:00:00Z", guestArriving: true }),
      task({ id: "c", roomNumber: "101", dueAt: "2026-11-10T05:00:00Z", guestArriving: true }),
    ]);
    expect(sorted.map((t) => t.roomNumber)).toEqual(["101", "104", "401"]);
  });
  it("drops an arriving room to normal order once it is ready", () => {
    const sorted = sortByPriority([
      task({ id: "a", roomNumber: "101", guestArriving: true, status: "ready" }),
      task({ id: "b", roomNumber: "102" }),
    ]);
    expect(sorted.map((t) => t.roomNumber)).toEqual(["102", "101"]);
  });
  it("orders by due time, then task type, then room number naturally", () => {
    const due = "2026-11-10T06:00:00Z";
    const sorted = sortByPriority([
      task({ id: "a", roomNumber: "1001", dueAt: due }),
      task({ id: "b", roomNumber: "201", dueAt: due, type: "stay_over" }),
      task({ id: "c", roomNumber: "101", dueAt: due }),
      task({ id: "d", roomNumber: "301", dueAt: "2026-11-10T05:00:00Z", type: "stay_over" }),
    ]);
    expect(sorted.map((t) => t.roomNumber)).toEqual(["301", "101", "1001", "201"]);
  });
  it("puts cancelled and ready tasks last", () => {
    const sorted = sortByPriority([
      task({ id: "a", status: "cancelled", dueAt: "2026-11-10T01:00:00Z" }),
      task({ id: "b", status: "awaiting_inspection" }),
    ]);
    expect(sorted.map((t) => t.id)).toEqual(["b", "a"]);
  });
});

describe("arrivingNotReady", () => {
  it("lists arriving rooms that are not vacant clean, in room order", () => {
    expect(
      arrivingNotReady([
        { number: "104", status: "vacant_dirty", guestArriving: true },
        { number: "101", status: "occupied", guestArriving: true },
        { number: "102", status: "vacant_clean", guestArriving: true },
        { number: "103", status: "vacant_dirty", guestArriving: false },
      ]),
    ).toEqual(["101", "104"]);
  });
});

describe("summarize", () => {
  it("counts the strip", () => {
    expect(
      summarize(
        [
          { status: "pending" },
          { status: "assigned" },
          { status: "cleaning" },
          { status: "awaiting_inspection" },
          { status: "ready" },
        ],
        [
          { status: "vacant_clean", isActive: true },
          { status: "vacant_clean", isActive: false },
          { status: "occupied", isActive: true },
        ],
      ),
    ).toEqual({ pending: 2, cleaning: 1, awaitingInspection: 1, readyRooms: 1 });
  });
});

describe("teamNow", () => {
  const t = (over: Partial<TeamTask> & { id: string }): TeamTask => ({
    ...task(over),
    assignedTo: null,
    finishedAt: null,
    checklist: { done: 0, total: 8 },
    ...over,
  });
  it("shows cleaning first, then waiting inspection, then next, else free", () => {
    const rows = teamNow(
      [{ id: "u1" }, { id: "u2" }, { id: "u3" }, { id: "u4" }],
      [
        t({
          id: "1",
          roomNumber: "401",
          assignedTo: "u1",
          status: "cleaning",
          checklist: { done: 5, total: 8 },
        }),
        t({ id: "2", roomNumber: "402", assignedTo: "u1", status: "assigned" }),
        t({
          id: "3",
          roomNumber: "404",
          assignedTo: "u2",
          status: "awaiting_inspection",
          finishedAt: "2026-11-10T03:40:00Z",
        }),
        t({ id: "4", roomNumber: "405", assignedTo: "u2", status: "assigned" }),
        t({
          id: "5",
          roomNumber: "107",
          assignedTo: "u3",
          status: "assigned",
          dueAt: "2026-11-10T08:00:00Z",
        }),
        t({
          id: "6",
          roomNumber: "106",
          assignedTo: "u3",
          status: "assigned",
          dueAt: "2026-11-10T07:00:00Z",
        }),
      ],
    );
    expect(rows.map((r) => r.state)).toEqual([
      { kind: "cleaning", roomNumber: "401", done: 5, total: 8 },
      { kind: "waiting_inspection", roomNumber: "404" },
      { kind: "next", roomNumber: "106" },
      { kind: "free" },
    ]);
  });
  it("names an arriving room as next before an earlier-due one", () => {
    const [row] = teamNow(
      [{ id: "u1" }],
      [
        t({
          id: "1",
          roomNumber: "201",
          assignedTo: "u1",
          status: "assigned",
          dueAt: "2026-11-10T01:00:00Z",
        }),
        t({
          id: "2",
          roomNumber: "104",
          assignedTo: "u1",
          status: "assigned",
          guestArriving: true,
        }),
      ],
    );
    expect(row!.state).toEqual({ kind: "next", roomNumber: "104" });
  });
});

describe("needsStayOver", () => {
  const stay = { checkIn: "2026-11-08", checkOut: "2026-11-12", bookingStatus: "checked_in" };
  it("cleans in-house guests staying tonight", () => {
    expect(needsStayOver(stay, "2026-11-10")).toBe(true);
  });
  it("skips arrival day and departure day", () => {
    expect(needsStayOver(stay, "2026-11-08")).toBe(false);
    expect(needsStayOver(stay, "2026-11-12")).toBe(false);
    expect(needsStayOver(stay, "2026-11-11")).toBe(true);
  });
  it("skips guests not checked in", () => {
    expect(needsStayOver({ ...stay, bookingStatus: "confirmed" }, "2026-11-10")).toBe(false);
  });
  it("opens the day after the audited date", () => {
    expect(nextBusinessDate("2026-11-30")).toBe("2026-12-01");
  });
});

describe("maintenance", () => {
  it("moves a ticket open → in progress → resolved", () => {
    expect(nextTicketStatus("open", "start")).toBe("in_progress");
    expect(nextTicketStatus("in_progress", "resolve")).toBe("resolved");
    expect(nextTicketStatus("open", "resolve")).toBe("resolved");
    expect(nextTicketStatus("in_progress", "start")).toBeNull();
    expect(nextTicketStatus("resolved", "cancel")).toBeNull();
  });
  it("ends a block today, or removes one that has not started", () => {
    expect(endBlock({ startDate: "2026-11-08" }, "2026-11-10")).toEqual({
      kind: "end",
      endDate: "2026-11-10",
    });
    expect(endBlock({ startDate: "2026-11-10" }, "2026-11-10")).toEqual({ kind: "delete" });
  });
  it("sorts open urgent tickets first", () => {
    const rows = [
      {
        id: "a",
        status: "resolved" as const,
        priority: "urgent" as const,
        createdAt: "2026-11-01",
      },
      { id: "b", status: "open" as const, priority: "low" as const, createdAt: "2026-11-01" },
      { id: "c", status: "open" as const, priority: "urgent" as const, createdAt: "2026-11-05" },
      {
        id: "d",
        status: "in_progress" as const,
        priority: "normal" as const,
        createdAt: "2026-11-09",
      },
    ];
    expect([...rows].sort(compareTickets).map((r) => r.id)).toEqual(["d", "c", "b", "a"]);
  });
});
