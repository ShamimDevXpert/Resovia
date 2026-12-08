import { describe, expect, it } from "vitest";
import { PROPERTY_TYPES, suggestPlan } from "./plans";
import { ROLE_KEYS, roleHasPermission } from "./roles";

describe("suggestPlan", () => {
  it("maps every property type to a plan", () => {
    expect(suggestPlan("home")).toBe("starter");
    expect(suggestPlan("guesthouse")).toBe("starter");
    expect(suggestPlan("hotel")).toBe("business");
    expect(suggestPlan("resort")).toBe("ultra");
    expect(suggestPlan("restaurant")).toBe("pos");
    expect(suggestPlan("hotel_group")).toBe("ultra");
    for (const type of PROPERTY_TYPES) expect(suggestPlan(type)).toBeTruthy();
  });
});

describe("roles", () => {
  it("owner can do anything; waiter cannot touch bookings", () => {
    expect(roleHasPermission("owner", "billing:manage")).toBe(true);
    expect(roleHasPermission("waiter", "bookings:write")).toBe(false);
    expect(roleHasPermission("front_desk", "bookings:write")).toBe(true);
  });
  it("manager cannot manage billing", () => {
    expect(roleHasPermission("manager", "billing:manage")).toBe(false);
  });
  it("has 11 system roles", () => {
    expect(ROLE_KEYS).toHaveLength(11);
  });
});
