import { describe, expect, it } from "vitest";
import { addDays } from "../rates/dates";
import type { BoardRoom } from "../bookings/types";
import {
  computeLineTax,
  effectiveLines,
  priceCharge,
  refundableAmount,
  refundPayment,
  reverseLine,
  roundBps,
  roundToUnit,
  summarizeFolio,
} from "./math";
import {
  canUseRoomForCheckIn,
  checkInRoomOptions,
  checkOutGuard,
  DEFAULT_STAY_POLICY,
  earlyCheckIn,
  feeAmount,
  isClockTime,
  lateCheckOut,
  localClock,
  roomNightCharges,
} from "./stay";
import type { ChargeInput, FolioLine, FolioPayment, TaxRates } from "./types";

/**
 * docs/PLAN.md §9 is still a stub, so these cases come from the founder's
 * rules: service charge first, VAT on subtotal + service charge, line-level
 * rounding, and a rounding line on the grand total. Amounts are paisa.
 */

const DEFAULT: TaxRates = { serviceChargeBps: 1000, vatBps: 1500 };
let seq = 0;
const post = (
  charge: Partial<ChargeInput> & Pick<ChargeInput, "amount">,
  rates = DEFAULT,
): FolioLine => ({
  id: `l${++seq}`,
  reversesId: null,
  ...priceCharge(
    { kind: "room", description: "Room", serviceCharge: true, vat: true, ...charge },
    rates,
  ),
});
const pay = (amount: number, fields: Partial<FolioPayment> = {}): FolioPayment => ({
  id: `p${++seq}`,
  method: "cash",
  amount,
  reversesId: null,
  ...fields,
});

describe("roundBps", () => {
  it("rounds half away from zero", () => {
    expect(roundBps(5, 1000)).toBe(1); // 0.5 → 1
    expect(roundBps(-5, 1000)).toBe(-1);
    expect(roundBps(4, 1000)).toBe(0); // 0.4 → 0
    expect(roundBps(15, 1000)).toBe(2); // 1.5 → 2
  });
  it("is exact for large amounts", () => {
    // ৳9,99,99,999.99 at 15%
    expect(roundBps(9_999_999_999, 1500)).toBe(1_500_000_000);
  });
  it("refuses fractions", () => {
    expect(() => roundBps(1.5, 1000)).toThrow();
  });
});

describe("roundToUnit (the rounding line)", () => {
  it("rounds to the nearest whole taka by default unit 100", () => {
    expect(roundToUnit(12_350, 100)).toBe(12_400);
    expect(roundToUnit(12_349, 100)).toBe(12_300);
    expect(roundToUnit(-12_350, 100)).toBe(-12_400);
  });
  it("unit 1 or 0 means no rounding", () => {
    expect(roundToUnit(12_345, 1)).toBe(12_345);
    expect(roundToUnit(12_345, 0)).toBe(12_345);
  });
  it("supports other units (৳0.50, ৳10)", () => {
    expect(roundToUnit(12_324, 50)).toBe(12_300);
    expect(roundToUnit(12_325, 50)).toBe(12_350);
    expect(roundToUnit(12_499, 1000)).toBe(12_000);
    expect(roundToUnit(12_500, 1000)).toBe(13_000);
  });
});

describe("computeLineTax", () => {
  it("default 10% service charge then 15% VAT on net + service charge", () => {
    // ৳5,000 → SC ৳500, VAT 15% of ৳5,500 = ৳825, total ৳6,325
    expect(computeLineTax(500_000, { serviceCharge: true, vat: true }, DEFAULT)).toEqual({
      serviceCharge: 50_000,
      vat: 82_500,
      total: 632_500,
    });
  });
  it("VAT is not computed on the net amount alone", () => {
    const { vat } = computeLineTax(100_000, { serviceCharge: true, vat: true }, DEFAULT);
    expect(vat).toBe(16_500); // 15% of 110 000, not 15 000
  });
  it("rounds each tax on the line", () => {
    // ৳3,333.33: SC 33 333.3 → 33 333; VAT 15% of 366 666 = 54 999.9 → 55 000
    expect(computeLineTax(333_333, { serviceCharge: true, vat: true }, DEFAULT)).toEqual({
      serviceCharge: 33_333,
      vat: 55_000,
      total: 421_666,
    });
  });
  it("VAT only", () => {
    expect(computeLineTax(100_000, { serviceCharge: false, vat: true }, DEFAULT)).toEqual({
      serviceCharge: 0,
      vat: 15_000,
      total: 115_000,
    });
  });
  it("service charge only", () => {
    expect(computeLineTax(100_000, { serviceCharge: true, vat: false }, DEFAULT)).toEqual({
      serviceCharge: 10_000,
      vat: 0,
      total: 110_000,
    });
  });
  it("untaxed", () => {
    expect(computeLineTax(100_000, { serviceCharge: false, vat: false }, DEFAULT).total).toBe(
      100_000,
    );
  });
  it("uses the property's own rates (5% SC, 7.5% VAT)", () => {
    // SC 5 000; VAT 7.5% of 105 000 = 7 875
    expect(
      computeLineTax(
        100_000,
        { serviceCharge: true, vat: true },
        { serviceChargeBps: 500, vatBps: 750 },
      ),
    ).toEqual({ serviceCharge: 5_000, vat: 7_875, total: 112_875 });
  });
  it("zero rates", () => {
    expect(
      computeLineTax(
        100_000,
        { serviceCharge: true, vat: true },
        { serviceChargeBps: 0, vatBps: 0 },
      ).total,
    ).toBe(100_000);
  });
  it("refuses bad rates and fractional amounts", () => {
    expect(() =>
      computeLineTax(100, { serviceCharge: true, vat: true }, { serviceChargeBps: -1, vatBps: 0 }),
    ).toThrow();
    expect(() =>
      computeLineTax(
        100,
        { serviceCharge: true, vat: true },
        { serviceChargeBps: 0, vatBps: 10_001 },
      ),
    ).toThrow();
    expect(() => computeLineTax(100.5, { serviceCharge: true, vat: true }, DEFAULT)).toThrow();
  });
  it("discount lines reduce service charge and VAT", () => {
    // -৳500: SC -50, VAT 15% of -550 = -82.50
    expect(computeLineTax(-50_000, { serviceCharge: true, vat: true }, DEFAULT)).toEqual({
      serviceCharge: -5_000,
      vat: -8_250,
      total: -63_250,
    });
  });
  it("a negative line rounds as the mirror of the positive one", () => {
    const pos = computeLineTax(333, { serviceCharge: true, vat: true }, DEFAULT);
    const neg = computeLineTax(-333, { serviceCharge: true, vat: true }, DEFAULT);
    expect(neg.total).toBe(-pos.total);
  });
});

describe("priceCharge", () => {
  it("refuses positive discounts and negative room charges", () => {
    expect(() => post({ kind: "discount", amount: 100 })).toThrow();
    expect(() => post({ kind: "room", amount: -100 })).toThrow();
    expect(() => post({ kind: "extra", amount: -100 })).toThrow();
  });
  it("allows negative adjustments, untaxed by default flags passed in", () => {
    const l = post({ kind: "adjustment", amount: -1_000, serviceCharge: false, vat: false });
    expect(l.total).toBe(-1_000);
  });
  it("keeps the service date", () => {
    expect(post({ amount: 100, serviceDate: "2027-01-04" }).serviceDate).toBe("2027-01-04");
  });
});

describe("summarizeFolio", () => {
  it("line-level rounding differs from rounding the subtotal, and the line sum wins", () => {
    // Three ৳3.33 extras: per line SC 33, VAT 15% of 366 = 54.9 → 55, total 421.
    const lines = [1, 2, 3].map(() => post({ kind: "extra", amount: 333 }));
    const t = summarizeFolio(lines, [], { roundingUnit: 1 });
    expect(t.serviceCharge).toBe(99);
    expect(t.vat).toBe(165);
    expect(t.gross).toBe(1_263);
    // Computing on the 999 subtotal would give 100 + 165 = 1 264.
    expect(computeLineTax(999, { serviceCharge: true, vat: true }, DEFAULT).total).toBe(1_264);
  });
  it("adds a rounding line to reach a whole taka", () => {
    const t = summarizeFolio([post({ amount: 333_333 })], [], { roundingUnit: 100 });
    expect(t.gross).toBe(421_666);
    expect(t.total).toBe(421_700);
    expect(t.rounding).toBe(34);
  });
  it("rounding line can be negative", () => {
    const t = summarizeFolio([post({ amount: 100_010, serviceCharge: false, vat: false })], [], {
      roundingUnit: 100,
    });
    expect(t.rounding).toBe(-10);
    expect(t.total).toBe(100_000);
  });
  it("no rounding line when the total is already whole", () => {
    const t = summarizeFolio([post({ amount: 500_000 })], [], { roundingUnit: 100 });
    expect(t.rounding).toBe(0);
    expect(t.total).toBe(632_500);
  });
  it("splits room bill (nights, fees, discount) from extras", () => {
    const lines = [
      post({ kind: "room", amount: 500_000 }),
      post({ kind: "early_check_in", amount: 100_000 }),
      post({ kind: "discount", amount: -50_000 }),
      post({ kind: "extra", amount: 20_000 }),
      post({ kind: "adjustment", amount: 5_000, serviceCharge: false, vat: false }),
    ];
    const t = summarizeFolio(lines, [], { roundingUnit: 1 });
    expect(t.roomBill).toBe(632_500 + 126_500 - 63_250);
    expect(t.extras).toBe(25_300 + 5_000);
    expect(t.roomBill + t.extras).toBe(t.gross);
  });
  it("balance is total less payments less refunds", () => {
    const p = pay(300_000);
    const t = summarizeFolio([post({ amount: 500_000 })], [p, pay(-50_000, { reversesId: p.id })], {
      roundingUnit: 100,
    });
    expect(t.paid).toBe(250_000);
    expect(t.balance).toBe(632_500 - 250_000);
  });
  it("overpayment leaves a negative balance", () => {
    const t = summarizeFolio([post({ amount: 100_000 })], [pay(200_000)], { roundingUnit: 100 });
    expect(t.balance).toBe(126_500 - 200_000);
  });
  it("an empty folio is all zero", () => {
    expect(summarizeFolio([], [], { roundingUnit: 100 })).toEqual({
      subtotal: 0,
      serviceCharge: 0,
      vat: 0,
      gross: 0,
      rounding: 0,
      total: 0,
      roomBill: 0,
      extras: 0,
      paid: 0,
      balance: 0,
    });
  });
  it("deposit taken before check-in counts as paid", () => {
    const t = summarizeFolio([post({ amount: 500_000 })], [pay(100_000, { method: "bkash" })], {
      roundingUnit: 100,
    });
    expect(t.balance).toBe(532_500);
  });
});

describe("reversals", () => {
  it("a reversal is the exact negative and nets to zero", () => {
    const original = post({ amount: 333_333 });
    const reversal = { id: "r1", ...reverseLine(original, [original]) };
    expect(reversal.reversesId).toBe(original.id);
    const t = summarizeFolio([original, reversal], [], { roundingUnit: 100 });
    expect(t.total).toBe(0);
    expect(t.vat).toBe(0);
  });
  it("copies the frozen tax even after the property changes its rates", () => {
    const original = post({ amount: 100_000 });
    const reversal = reverseLine(original, [original]);
    expect(reversal.vat).toBe(-original.vat);
    // A recompute at new rates would not net to zero; the reversal does.
    const recompute = computeLineTax(
      -100_000,
      { serviceCharge: true, vat: true },
      { serviceChargeBps: 500, vatBps: 750 },
    );
    expect(recompute.total).not.toBe(-original.total);
    expect(reversal.total).toBe(-original.total);
  });
  it("cannot reverse twice or reverse a reversal", () => {
    const original = post({ amount: 1_000 });
    const reversal = { id: "r2", ...reverseLine(original, [original]) };
    expect(() => reverseLine(original, [original, reversal])).toThrow(/already/);
    expect(() => reverseLine(reversal, [original, reversal])).toThrow(/cannot be reversed/);
  });
  it("effectiveLines drops both halves of a reversed pair", () => {
    const a = post({ amount: 1_000 });
    const b = post({ amount: 2_000 });
    const r = { id: "r3", ...reverseLine(a, [a, b]) };
    expect(effectiveLines([a, b, r]).map((l) => l.id)).toEqual([b.id]);
  });
});

describe("refunds", () => {
  it("full refund by default", () => {
    const p = pay(100_000, { method: "bkash" });
    expect(refundPayment(p, [p])).toEqual({ method: "bkash", amount: -100_000, reversesId: p.id });
  });
  it("partial refunds until nothing is left", () => {
    const p = pay(100_000);
    const r1 = { id: "x1", ...refundPayment(p, [p], 30_000) };
    expect(refundableAmount(p, [p, r1])).toBe(70_000);
    expect(() => refundPayment(p, [p, r1], 70_001)).toThrow(/At most/);
    const r2 = { id: "x2", ...refundPayment(p, [p, r1], 70_000) };
    expect(refundableAmount(p, [p, r1, r2])).toBe(0);
  });
  it("cannot refund a refund or a zero amount", () => {
    const p = pay(100_000);
    const r = { id: "x3", ...refundPayment(p, [p], 10) };
    expect(() => refundPayment(r, [p, r])).toThrow();
    expect(() => refundPayment(p, [p, r], 0)).toThrow();
  });
});

describe("early check-in and late check-out", () => {
  // Asia/Dhaka is UTC+6.
  const tz = "Asia/Dhaka";
  it("localClock reads the property's wall clock", () => {
    expect(localClock(new Date("2027-01-04T05:30:00Z"), tz)).toEqual({
      date: "2027-01-04",
      time: "11:30",
    });
    expect(localClock(new Date("2027-01-03T19:00:00Z"), tz)).toEqual({
      date: "2027-01-04",
      time: "01:00",
    });
  });
  it("early before check-in time on the arrival day, fee = 50% of first night by default", () => {
    const r = earlyCheckIn({
      now: new Date("2027-01-04T05:00:00Z"), // 11:00
      timeZone: tz,
      arrival: "2027-01-04",
      policy: DEFAULT_STAY_POLICY,
      firstNightRate: 500_000,
    });
    expect(r).toEqual({ early: true, fee: 250_000 });
  });
  it("not early at exactly check-in time", () => {
    const r = earlyCheckIn({
      now: new Date("2027-01-04T08:00:00Z"), // 14:00
      timeZone: tz,
      arrival: "2027-01-04",
      policy: DEFAULT_STAY_POLICY,
      firstNightRate: 500_000,
    });
    expect(r).toEqual({ early: false, fee: 0 });
  });
  it("a late arrival (after the arrival day) is never early", () => {
    const r = earlyCheckIn({
      now: new Date("2027-01-05T03:00:00Z"),
      timeZone: tz,
      arrival: "2027-01-04",
      policy: DEFAULT_STAY_POLICY,
      firstNightRate: 500_000,
    });
    expect(r.early).toBe(false);
  });
  it("flat fee", () => {
    expect(feeAmount({ mode: "flat", amount: 150_000 }, 999_999)).toBe(150_000);
    expect(() => feeAmount({ mode: "flat", amount: -1 }, 0)).toThrow();
    expect(() => feeAmount({ mode: "percent_of_night", bps: 10_001 }, 0)).toThrow();
  });
  it("late after check-out time on the departure day", () => {
    const base = {
      timeZone: tz,
      departure: "2027-01-06",
      policy: DEFAULT_STAY_POLICY,
      lastNightRate: 400_000,
    };
    expect(lateCheckOut({ ...base, now: new Date("2027-01-06T06:00:00Z") })).toEqual({
      late: false,
      fee: 0,
    }); // 12:00
    expect(lateCheckOut({ ...base, now: new Date("2027-01-06T06:01:00Z") })).toEqual({
      late: true,
      fee: 200_000,
    });
    expect(lateCheckOut({ ...base, now: new Date("2027-01-07T01:00:00Z") }).late).toBe(true);
    expect(lateCheckOut({ ...base, now: new Date("2027-01-05T10:00:00Z") }).late).toBe(false); // early departure
  });
  it("validates HH:MM", () => {
    expect(isClockTime("14:00")).toBe(true);
    expect(isClockTime("24:00")).toBe(false);
    expect(isClockTime("9:00")).toBe(false);
  });
});

describe("checkOutGuard", () => {
  it("blocks a balance due", () => {
    expect(checkOutGuard({ balance: 1, billToCompany: false })).toEqual({
      ok: false,
      reason: "balance_due",
      amount: 1,
    });
  });
  it("bill to company turns the balance into a receivable", () => {
    expect(checkOutGuard({ balance: 50_000, billToCompany: true })).toEqual({
      ok: true,
      receivable: 50_000,
    });
  });
  it("settled folio checks out", () => {
    expect(checkOutGuard({ balance: 0, billToCompany: false })).toEqual({
      ok: true,
      receivable: 0,
    });
  });
  it("overpayment must be refunded first", () => {
    expect(checkOutGuard({ balance: -100, billToCompany: false })).toEqual({
      ok: false,
      reason: "refund_due",
      amount: 100,
    });
  });
});

describe("check-in rooms", () => {
  const room = (id: string, status: BoardRoom["status"], isActive = true): BoardRoom => ({
    id,
    number: id,
    roomTypeId: "deluxe",
    isActive,
    floor: 1,
    features: [],
    status,
  });
  it("ready rooms first, dirty ones need an override, occupied/out-of-order/inactive hidden", () => {
    const opts = checkInRoomOptions([
      room("110", "vacant_clean"),
      room("102", "vacant_dirty"),
      room("101", "occupied"),
      room("103", "out_of_order"),
      room("104", "vacant_clean", false),
      room("9", "vacant_clean"),
    ]);
    expect(opts.map((o) => [o.number, o.ready])).toEqual([
      ["9", true],
      ["110", true],
      ["102", false],
    ]);
  });
  it("override allows a dirty room but never an occupied one", () => {
    expect(canUseRoomForCheckIn(room("1", "vacant_dirty"), false)).toEqual({
      ok: false,
      reason: "not_ready",
    });
    expect(canUseRoomForCheckIn(room("1", "vacant_dirty"), true)).toEqual({ ok: true });
    expect(canUseRoomForCheckIn(room("1", "occupied"), true)).toEqual({
      ok: false,
      reason: "unavailable",
    });
    expect(canUseRoomForCheckIn(room("1", "out_of_order"), true)).toEqual({
      ok: false,
      reason: "unavailable",
    });
  });
});

describe("roomNightCharges", () => {
  it("one taxable line per night with its date", () => {
    const charges = roomNightCharges({
      roomLabel: "101",
      checkIn: "2027-01-30",
      nightlyRates: [500_000, 600_000, 600_000],
      addDays,
    });
    expect(charges.map((c) => [c.serviceDate, c.amount])).toEqual([
      ["2027-01-30", 500_000],
      ["2027-01-31", 600_000],
      ["2027-02-01", 600_000],
    ]);
    expect(charges.every((c) => c.kind === "room" && c.serviceCharge && c.vat)).toBe(true);
  });
});
