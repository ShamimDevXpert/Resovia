import { describe, expect, it } from "vitest";
import {
  auditWindow,
  isAuditTime,
  isNoShow,
  localClock,
  nightOn,
  openBusinessDate,
  postedKey,
  renderDailyReport,
  roomNightsToPost,
  type NightAuditSummary,
} from "./index";

const TZ = "Asia/Dhaka"; // UTC+6, no DST
const at = (iso: string) => new Date(iso);

describe("localClock", () => {
  it("reads the property's wall clock", () => {
    expect(localClock(TZ, at("2026-12-08T20:30:00Z"))).toEqual({
      date: "2026-12-09",
      minutes: 150,
    });
  });
});

describe("auditWindow", () => {
  const base = { timeZone: TZ, auditTime: "02:00" };

  it("closes yesterday before the first audit, once 02:00 local has passed", () => {
    // 01:59 local on the 9th: not yet.
    expect(
      auditWindow({ ...base, businessDate: null, now: at("2026-12-08T19:59:00Z") }),
    ).toMatchObject({
      closing: "2026-12-08",
      due: false,
    });
    // 02:00 local on the 9th: close the 8th.
    expect(
      auditWindow({ ...base, businessDate: null, now: at("2026-12-08T20:00:00Z") }),
    ).toMatchObject({
      closing: "2026-12-08",
      due: true,
    });
  });

  it("closes the open business date the next night", () => {
    const w = auditWindow({ ...base, businessDate: "2026-12-09", now: at("2026-12-09T12:00:00Z") });
    expect(w).toEqual({
      closing: "2026-12-09",
      due: false,
      dueFrom: { date: "2026-12-10", time: "02:00" },
    });
    expect(
      auditWindow({ ...base, businessDate: "2026-12-09", now: at("2026-12-09T20:00:00Z") }).due,
    ).toBe(true);
  });

  it("is due at once when days were missed", () => {
    const w = auditWindow({ ...base, businessDate: "2026-12-01", now: at("2026-12-09T00:00:00Z") });
    expect(w).toMatchObject({ closing: "2026-12-01", due: true });
  });

  it("honours a later audit time", () => {
    const late = { ...base, auditTime: "05:30", businessDate: "2026-12-09" };
    expect(auditWindow({ ...late, now: at("2026-12-09T23:29:00Z") }).due).toBe(false);
    expect(auditWindow({ ...late, now: at("2026-12-09T23:30:00Z") }).due).toBe(true);
  });

  it("works in a zone west of UTC", () => {
    const w = auditWindow({
      timeZone: "America/New_York",
      auditTime: "02:00",
      businessDate: "2026-12-09",
      now: at("2026-12-10T07:00:00Z"), // 02:00 EST
    });
    expect(w.due).toBe(true);
  });
});

describe("openBusinessDate", () => {
  it("uses the stored date, or the calendar date before the first audit", () => {
    expect(
      openBusinessDate({
        businessDate: "2026-12-01",
        timeZone: TZ,
        now: at("2026-12-09T00:00:00Z"),
      }),
    ).toBe("2026-12-01");
    expect(
      openBusinessDate({ businessDate: null, timeZone: TZ, now: at("2026-12-08T19:00:00Z") }),
    ).toBe("2026-12-09");
  });
});

describe("isAuditTime", () => {
  it("accepts HH:MM in 24 hours", () => {
    expect(isAuditTime("02:00")).toBe(true);
    expect(isAuditTime("23:59")).toBe(true);
    expect(isAuditTime("24:00")).toBe(false);
    expect(isAuditTime("2:00")).toBe(false);
  });
});

describe("room nights", () => {
  const line = {
    bookingRoomId: "a",
    checkIn: "2026-12-08",
    checkOut: "2026-12-11",
    nightlyRates: [500000, 550000, 600000],
  };

  it("finds the rate of a covered night", () => {
    expect(nightOn(line, "2026-12-08")).toEqual({ index: 0, rate: 500000 });
    expect(nightOn(line, "2026-12-10")).toEqual({ index: 2, rate: 600000 });
    expect(nightOn(line, "2026-12-11")).toBeNull(); // departure day
    expect(nightOn(line, "2026-12-07")).toBeNull();
  });

  it("posts only nights with no effective charge yet", () => {
    const other = { ...line, bookingRoomId: "b" };
    const posted = new Set([postedKey("a", "2026-12-09")]);
    expect(roomNightsToPost([line, other], posted, "2026-12-09")).toEqual([
      { bookingRoomId: "b", serviceDate: "2026-12-09", amount: 550000 },
    ]);
  });

  it("posts nothing when check-in already charged the stay", () => {
    const posted = new Set(
      ["2026-12-08", "2026-12-09", "2026-12-10"].map((d) => postedKey("a", d)),
    );
    expect(roomNightsToPost([line], posted, "2026-12-10")).toEqual([]);
  });
});

describe("isNoShow", () => {
  it("is a confirmed booking whose arrival day has closed", () => {
    expect(isNoShow({ status: "confirmed", checkIn: "2026-12-08" }, "2026-12-08")).toBe(true);
    expect(isNoShow({ status: "confirmed", checkIn: "2026-12-09" }, "2026-12-08")).toBe(false);
    expect(isNoShow({ status: "tentative", checkIn: "2026-12-08" }, "2026-12-08")).toBe(false);
    expect(isNoShow({ status: "checked_in", checkIn: "2026-12-08" }, "2026-12-08")).toBe(false);
  });
});

describe("renderDailyReport", () => {
  const summary: NightAuditSummary = {
    businessDate: "2026-12-08",
    nextBusinessDate: "2026-12-09",
    propertyName: "Azure Bay <Resort>",
    timeZone: TZ,
    roomCharges: { inHouseLines: 4, posted: 1, amountPaisa: 500000 },
    noShows: { count: 1, codes: ["BK-0007"] },
    stayOverTasks: { created: 3 },
    openCashboxes: [{ name: "Front desk", businessDate: "2026-12-08", openedBy: "Nadia" }],
    warnings: {
      dueOutNotCheckedOut: [{ code: "BK-0003", guest: "Rahim" }],
      unconfirmedArrivals: [],
    },
    day: {
      roomsAvailable: 18,
      roomsSold: 9,
      occupancyBps: 5000,
      roomRevenuePaisa: 4500000,
      adrPaisa: 500000,
      revparPaisa: 250000,
      arrivals: 3,
      departures: 2,
      inHouse: 9,
      payments: [{ method: "cash", amountPaisa: 1234567 }],
      paymentsTotalPaisa: 1234567,
      restaurant: { orders: 12, salesPaisa: 2500000 },
    },
  };

  it("renders English text and escaped HTML", () => {
    const r = renderDailyReport(summary, "en");
    expect(r.subject).toBe("Azure Bay <Resort>: daily report for 2026-12-08");
    expect(r.text).toContain("Occupancy: 50.0% (9/18)");
    expect(r.text).toContain("Payments received: Cash: ৳12,345.67");
    expect(r.text).toContain('Cashbox "Front desk" from 2026-12-08 is still open');
    expect(r.text).toContain("BK-0003 (Rahim) was due to leave");
    expect(r.html).toContain("Azure Bay &#60;Resort&#62;");
    expect(r.html).not.toContain("<Resort>");
  });

  it("renders Bangla with Bangla digits", () => {
    const r = renderDailyReport(
      {
        ...summary,
        openCashboxes: [],
        warnings: { dueOutNotCheckedOut: [], unconfirmedArrivals: [] },
      },
      "bn",
    );
    expect(r.subject).toContain("২০২৬-১২-০৮");
    expect(r.text).toContain("৫০.০%");
    expect(r.text).toContain("দেখার মতো কিছু নেই।");
  });
});
