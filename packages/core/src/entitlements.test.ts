import { describe, expect, it } from "vitest";
import {
  FEATURES,
  PLAN_FEATURES,
  cheapestPlanFor,
  featuresFor,
  hasFeature,
  type Feature,
} from "./entitlements";
import { MODULES } from "./modules";

describe("entitlements", () => {
  it("Starter unlocks stays but not restaurant, staff or AI", () => {
    const sub = { planCode: "starter" as const };
    expect(hasFeature(sub, "bookings")).toBe(true);
    expect(hasFeature(sub, "cashbox")).toBe(true);
    expect(hasFeature(sub, "restaurant")).toBe(false);
    expect(hasFeature(sub, "staff")).toBe(false);
    expect(hasFeature(sub, "ai")).toBe(false);
  });

  it("each plan is a superset of the one below it", () => {
    for (const f of PLAN_FEATURES.starter) expect(PLAN_FEATURES.business.has(f)).toBe(true);
    for (const f of PLAN_FEATURES.business) expect(PLAN_FEATURES.ultra.has(f)).toBe(true);
  });

  it("Ultra unlocks every feature", () => {
    for (const f of FEATURES) expect(PLAN_FEATURES.ultra.has(f)).toBe(true);
  });

  it("only Ultra gets Full HR and AI", () => {
    expect(hasFeature({ planCode: "business" }, "hr_full")).toBe(false);
    expect(hasFeature({ planCode: "ultra" }, "hr_full")).toBe(true);
    expect(hasFeature({ planCode: "ultra" }, "ai")).toBe(true);
  });

  it("POS is restaurant-only: no bookings or rooms", () => {
    const sub = { planCode: "pos" as const };
    expect(hasFeature(sub, "restaurant")).toBe(true);
    expect(hasFeature(sub, "cashbox")).toBe(true);
    expect(hasFeature(sub, "bookings")).toBe(false);
    expect(hasFeature(sub, "rooms")).toBe(false);
  });

  it("Custom gets core features plus exactly what is listed", () => {
    const sub = {
      planCode: "custom" as const,
      customFeatures: ["bookings", "ai", "not-a-feature"],
    };
    const features = featuresFor(sub);
    expect(features.has("bookings")).toBe(true);
    expect(features.has("ai")).toBe(true);
    expect(features.has("dashboard")).toBe(true);
    expect(features.has("restaurant")).toBe(false);
    expect([...features].includes("not-a-feature" as Feature)).toBe(false);
  });

  it("add-ons extend a standard plan", () => {
    expect(hasFeature({ planCode: "starter", customFeatures: ["inventory"] }, "inventory")).toBe(
      true,
    );
  });

  it("cancelled subscriptions keep only billing, settings and help", () => {
    const sub = { planCode: "ultra" as const, status: "cancelled" as const };
    expect(hasFeature(sub, "billing")).toBe(true);
    expect(hasFeature(sub, "bookings")).toBe(false);
  });

  it("no subscription means no access", () => {
    expect(hasFeature(null, "dashboard")).toBe(false);
  });

  it("lock badges name the cheapest unlocking plan", () => {
    expect(cheapestPlanFor("bookings")).toBe("starter");
    expect(cheapestPlanFor("restaurant")).toBe("business");
    expect(cheapestPlanFor("ai")).toBe("ultra");
    expect(cheapestPlanFor("hr_full")).toBe("ultra");
  });

  it("every gated module points at a known feature", () => {
    for (const m of MODULES) {
      if (m.feature) expect(FEATURES).toContain(m.feature);
    }
  });
});

describe("restaurant-only tenants", () => {
  it("hide hotel modules for the POS plan and keep them for hotel plans", async () => {
    const { MODULES, isRestaurantOnly, showsModule } = await import("./modules");
    const pos = PLAN_FEATURES.pos;
    expect(isRestaurantOnly(pos)).toBe(true);
    const visible = MODULES.filter((m) => showsModule(m, pos)).map((m) => m.id);
    expect(visible).toContain("restaurant");
    expect(visible).toContain("cashbox");
    for (const id of [
      "bookings",
      "rooms",
      "housekeeping",
      "guests",
      "meals",
      "services",
      "website",
    ])
      expect(visible).not.toContain(id);
    for (const plan of ["starter", "business", "ultra"] as const)
      expect(MODULES.filter((m) => showsModule(m, PLAN_FEATURES[plan])).length).toBe(
        MODULES.length,
      );
  });
});
