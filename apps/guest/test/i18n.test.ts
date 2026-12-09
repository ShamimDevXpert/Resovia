import { describe, expect, it } from "vitest";
import { bn } from "../src/lib/i18n/bn";
import { en } from "../src/lib/i18n/en";
import { pickLocale, translate } from "../src/lib/i18n/translate";

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe("Guest app strings", () => {
  it("has every English key in Bangla, with the same placeholders", () => {
    expect(Object.keys(bn).sort()).toEqual(Object.keys(en).sort());
    for (const key of Object.keys(en) as (keyof typeof en)[]) {
      expect(placeholders(bn[key]), key).toEqual(placeholders(en[key]));
      expect(bn[key].trim(), key).not.toBe("");
    }
  });

  it("fills placeholders", () => {
    expect(translate("en", "trips.code", { code: "AB-1" })).toBe("Booking AB-1");
    expect(translate("bn", "trips.code", { code: "AB-1" })).toBe("বুকিং AB-1");
  });

  it("follows the phone language", () => {
    expect(pickLocale(["bn-BD"])).toBe("bn");
    expect(pickLocale(["fr-FR"])).toBe("en");
  });
});
