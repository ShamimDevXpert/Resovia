import { describe, expect, it } from "vitest";
import {
  bpsToCsv,
  csvCell,
  datesInclusive,
  occupancyByDay,
  paisaToCsv,
  prorateDiscount,
  reportRange,
  ReportRangeError,
  revenueBySource,
  roomKpis,
  soldNights,
  toCsv,
} from "./index";

describe("roomKpis", () => {
  it("computes occupancy, ADR and RevPAR in integers", () => {
    expect(roomKpis({ available: 18, sold: 9, revenue: 4_500_000 })).toEqual({
      occupancyBps: 5000,
      adrPaisa: 500_000,
      revparPaisa: 250_000,
    });
  });
  it("rounds half up", () => {
    expect(roomKpis({ available: 3, sold: 1, revenue: 100 })).toEqual({
      occupancyBps: 3333,
      adrPaisa: 100,
      revparPaisa: 33,
    });
    expect(roomKpis({ available: 3, sold: 2, revenue: 1 }).occupancyBps).toBe(6667);
  });
  it("is zero, not NaN, with nothing to divide by", () => {
    expect(roomKpis({ available: 0, sold: 0, revenue: 0 })).toEqual({
      occupancyBps: 0,
      adrPaisa: 0,
      revparPaisa: 0,
    });
  });
});

describe("prorateDiscount", () => {
  it("spreads by rate and sums exactly", () => {
    const shares = prorateDiscount([500_000, 500_000, 1_000_000], 100_001);
    expect(shares.reduce((a, b) => a + b, 0)).toBe(100_001);
    expect(shares).toEqual([25_000, 25_000, 50_001]);
  });
  it("never discounts more than the rates", () => {
    expect(prorateDiscount([100, 100], 1_000)).toEqual([100, 100]);
  });
  it("is zero without a discount", () => {
    expect(prorateDiscount([100, 200], 0)).toEqual([0, 0]);
  });
});

describe("soldNights", () => {
  const lines = [
    {
      bookingId: "b1",
      source: "direct",
      roomTypeId: "t1",
      checkIn: "2026-12-01",
      nightlyRates: [1000, 1000],
    },
    {
      bookingId: "b1",
      source: "direct",
      roomTypeId: "t2",
      checkIn: "2026-12-02",
      nightlyRates: [2000],
    },
    {
      bookingId: "b2",
      source: "ota",
      roomTypeId: "t1",
      checkIn: "2026-12-02",
      nightlyRates: [1500, 1500],
    },
  ];
  it("expands nights, spreads booking discounts across rooms and clips to the range", () => {
    const nights = soldNights(lines, new Map([["b1", 400]]), "2026-12-02", "2026-12-03");
    expect(nights).toEqual([
      { date: "2026-12-02", bookingId: "b1", source: "direct", roomTypeId: "t1", revenue: 900 },
      { date: "2026-12-02", bookingId: "b1", source: "direct", roomTypeId: "t2", revenue: 1800 },
      { date: "2026-12-02", bookingId: "b2", source: "ota", roomTypeId: "t1", revenue: 1500 },
      { date: "2026-12-03", bookingId: "b2", source: "ota", roomTypeId: "t1", revenue: 1500 },
    ]);
  });
});

describe("occupancyByDay and revenueBySource", () => {
  const nights = [
    { date: "2026-12-01", bookingId: "b1", source: "direct", roomTypeId: "t", revenue: 1000 },
    { date: "2026-12-01", bookingId: "b2", source: "ota", roomTypeId: "t", revenue: 3000 },
    { date: "2026-12-02", bookingId: "b2", source: "ota", roomTypeId: "t", revenue: 3000 },
  ];
  it("adds up per day and over the range", () => {
    const r = occupancyByDay(
      datesInclusive("2026-12-01", "2026-12-03"),
      (d) => (d === "2026-12-02" ? 9 : 10),
      nights,
    );
    expect(r.days.map((d) => [d.date, d.sold, d.available, d.occupancyBps])).toEqual([
      ["2026-12-01", 2, 10, 2000],
      ["2026-12-02", 1, 9, 1111],
      ["2026-12-03", 0, 10, 0],
    ]);
    expect(r.total).toEqual({
      available: 29,
      sold: 3,
      revenue: 7000,
      occupancyBps: 1034,
      adrPaisa: 2333,
      revparPaisa: 241,
    });
  });
  it("groups revenue by source, biggest first", () => {
    expect(revenueBySource(nights)).toEqual([
      { source: "ota", bookings: 1, nights: 2, revenue: 6000, adrPaisa: 3000, shareBps: 8571 },
      { source: "direct", bookings: 1, nights: 1, revenue: 1000, adrPaisa: 1000, shareBps: 1429 },
    ]);
  });
});

describe("reportRange", () => {
  it("orders the dates and caps the length", () => {
    expect(reportRange("2026-12-05", "2026-12-01")).toEqual({
      from: "2026-12-01",
      to: "2026-12-05",
    });
    expect(() => reportRange("2025-01-01", "2026-12-31")).toThrow(ReportRangeError);
    expect(datesInclusive("2026-12-30", "2027-01-01")).toEqual([
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
    ]);
  });
});

describe("CSV", () => {
  it("quotes, escapes and defuses formulas", () => {
    expect(csvCell('He said "hi", then left')).toBe('"He said ""hi"", then left"');
    expect(csvCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvCell("-12.50")).toBe("-12.50");
    expect(csvCell(null)).toBe("");
    expect(csvCell(42)).toBe("42");
  });
  it("starts with a BOM and uses CRLF", () => {
    expect(
      toCsv([
        ["a", "বাংলা"],
        [1, 2],
      ]),
    ).toBe("\uFEFFa,বাংলা\r\n1,2\r\n");
  });
  it("writes paisa as Taka and bps as percent", () => {
    expect(paisaToCsv(123456)).toBe("1234.56");
    expect(paisaToCsv(-5)).toBe("-0.05");
    expect(bpsToCsv(8550)).toBe("85.50");
  });
});
