import { describe, expect, it } from "vitest";
import {
  bestDiscount,
  checkPromoCode,
  discountAmount,
  discountRejection,
  type DiscountInput,
  type PromoCodeInput,
  type StayInput,
} from "./discounts";

const stay: StayInput = {
  roomTypeId: "deluxe",
  checkIn: "2027-01-10",
  checkOut: "2027-01-13",
  subtotal: 1_500_000,
};

const discount = (fields: Partial<DiscountInput> & Pick<DiscountInput, "id">): DiscountInput => ({
  name: fields.id,
  type: "percent",
  value: 1000,
  roomTypeIds: [],
  validFrom: null,
  validTo: null,
  minNights: 1,
  maxDiscount: null,
  autoApply: false,
  isActive: true,
  ...fields,
});

const promo = (fields: Partial<PromoCodeInput> = {}): PromoCodeInput => ({
  code: "WELCOME",
  discountId: "welcome",
  maxUses: null,
  usedCount: 0,
  validFrom: null,
  validTo: null,
  isActive: true,
  ...fields,
});

describe("discountRejection", () => {
  it("accepts an open discount", () => {
    expect(discountRejection(discount({ id: "a" }), stay)).toBeNull();
  });

  it.each<[Partial<DiscountInput>, string]>([
    [{ isActive: false }, "inactive"],
    [{ validFrom: "2027-01-11" }, "not_started"],
    [{ validTo: "2027-01-10" }, "expired"],
    [{ roomTypeIds: ["suite"] }, "room_type"],
    [{ minNights: 4 }, "min_nights"],
  ])("rejects %o as %s", (fields, reason) => {
    expect(discountRejection(discount({ id: "a", ...fields }), stay)).toBe(reason);
  });

  it("judges validity by check-in date, with validTo exclusive", () => {
    expect(
      discountRejection(
        discount({ id: "a", validFrom: "2027-01-10", validTo: "2027-01-11" }),
        stay,
      ),
    ).toBeNull();
  });

  it("accepts a stay of exactly the minimum nights", () => {
    expect(discountRejection(discount({ id: "a", minNights: 3 }), stay)).toBeNull();
  });
});

describe("discountAmount", () => {
  it("applies a percentage in basis points", () => {
    expect(discountAmount(discount({ id: "a", value: 1000 }), 1_500_000)).toBe(150_000);
  });

  it("caps a percentage at maxDiscount", () => {
    expect(
      discountAmount(discount({ id: "a", value: 5000, maxDiscount: 200_000 }), 1_500_000),
    ).toBe(200_000);
  });

  it("never takes off more than the subtotal", () => {
    expect(discountAmount(discount({ id: "a", type: "fixed", value: 900_000 }), 500_000)).toBe(
      500_000,
    );
  });
});

describe("checkPromoCode", () => {
  const discounts = [discount({ id: "welcome", type: "fixed", value: 100_000 })];

  it("matches codes case-insensitively and trims spaces", () => {
    const result = checkPromoCode("  welcome ", stay, [promo()], discounts);
    expect(result).toEqual({
      ok: true,
      discount: {
        discountId: "welcome",
        name: "welcome",
        amount: 100_000,
        source: "promo",
        code: "WELCOME",
      },
    });
  });

  it.each([
    ["NOPE", [promo()], "unknown_code"],
    ["WELCOME", [promo({ isActive: false })], "inactive"],
    ["WELCOME", [promo({ validFrom: "2027-02-01" })], "not_started"],
    ["WELCOME", [promo({ validTo: "2027-01-01" })], "expired"],
    ["WELCOME", [promo({ maxUses: 5, usedCount: 5 })], "used_up"],
  ] as const)("rejects %s with %o as %s", (code, promos, reason) => {
    expect(checkPromoCode(code, stay, [...promos], discounts)).toEqual({ ok: false, reason });
  });

  it("passes on the underlying discount's own rules", () => {
    const strict = [discount({ id: "welcome", roomTypeIds: ["suite"] })];
    expect(checkPromoCode("WELCOME", stay, [promo()], strict)).toEqual({
      ok: false,
      reason: "room_type",
    });
  });
});

describe("bestDiscount", () => {
  const auto10 = discount({ id: "auto10", value: 1000, autoApply: true });
  const auto5 = discount({ id: "auto5", value: 500, autoApply: true });
  const manual = discount({ id: "manual", value: 9000 });

  it("returns null when nothing applies", () => {
    expect(bestDiscount(stay, [manual])).toBeNull();
  });

  it("picks the largest automatic discount and ignores non-automatic ones", () => {
    expect(bestDiscount(stay, [auto5, auto10, manual])).toMatchObject({
      discountId: "auto10",
      amount: 150_000,
      source: "auto",
    });
  });

  it("does not stack: a larger promo replaces the automatic discount", () => {
    const code = checkPromoCode(
      "BIG",
      stay,
      [promo({ code: "BIG", discountId: "manual" })],
      [manual],
    );
    expect(bestDiscount(stay, [auto10, manual], code)).toMatchObject({
      discountId: "manual",
      amount: 1_350_000,
      source: "promo",
    });
  });

  it("keeps the automatic discount when the promo is smaller", () => {
    const small = discount({ id: "small", type: "fixed", value: 10_000 });
    const code = checkPromoCode("S", stay, [promo({ code: "S", discountId: "small" })], [small]);
    expect(bestDiscount(stay, [auto10, small], code)).toMatchObject({ discountId: "auto10" });
  });

  it("prefers the promo on a tie", () => {
    const same = discount({ id: "same", value: 1000 });
    const code = checkPromoCode(
      "SAME",
      stay,
      [promo({ code: "SAME", discountId: "same" })],
      [same],
    );
    expect(bestDiscount(stay, [auto10, same], code)).toMatchObject({ source: "promo" });
  });

  it("ignores a rejected promo", () => {
    expect(bestDiscount(stay, [auto5], { ok: false, reason: "expired" })).toMatchObject({
      discountId: "auto5",
    });
  });
});
