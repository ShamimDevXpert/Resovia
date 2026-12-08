import { describe, expect, it } from "vitest";
import { applyBps, formatTaka, takaToPaisa } from "./money";

describe("formatTaka", () => {
  it("uses lakh grouping and the Taka sign", () => {
    expect(formatTaka(123456789)).toBe("৳12,34,567.89");
    expect(formatTaka(2435000)).toBe("৳24,350");
    expect(formatTaka(99900)).toBe("৳999");
    expect(formatTaka(0)).toBe("৳0");
  });
  it("handles negatives, decimals and Bangla digits", () => {
    expect(formatTaka(-135000)).toBe("-৳1,350");
    expect(formatTaka(500000, { decimals: "always" })).toBe("৳5,000.00");
    expect(formatTaka(500000, { bangla: true })).toBe("৳৫,০০০");
    expect(formatTaka(500000, { symbol: false })).toBe("5,000");
  });
  it("accepts bigint", () => {
    expect(formatTaka(10000000000n)).toBe("৳10,00,00,000");
  });
});

describe("money helpers", () => {
  it("parses Taka to paisa", () => {
    expect(takaToPaisa("1,250.50")).toBe(125050);
    expect(takaToPaisa(20)).toBe(2000);
    expect(() => takaToPaisa("abc")).toThrow();
  });
  it("applies basis points", () => {
    expect(applyBps(100000, 1500)).toBe(15000);
    expect(applyBps(100000, 1000)).toBe(10000);
  });
});
