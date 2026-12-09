import { describe, expect, it } from "vitest";
import { bn } from "../src/lib/i18n/bn";
import { en } from "../src/lib/i18n/en";
import { pickLocale, translate } from "../src/lib/i18n/translate";

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe("Staff app strings", () => {
  it("has every English key in Bangla, with the same placeholders", () => {
    expect(Object.keys(bn).sort()).toEqual(Object.keys(en).sort());
    for (const key of Object.keys(en) as (keyof typeof en)[]) {
      expect(placeholders(bn[key]), key).toEqual(placeholders(en[key]));
      expect(bn[key].trim(), key).not.toBe("");
    }
  });

  it("fills placeholders and leaves missing ones visible", () => {
    expect(translate("en", "hk.room", { number: "204" })).toBe("Room 204");
    expect(translate("bn", "hk.room", { number: "204" })).toBe("রুম 204");
    expect(translate("en", "hk.room")).toBe("Room {number}");
  });

  it("follows the phone language", () => {
    expect(pickLocale(["bn-BD"])).toBe("bn");
    expect(pickLocale(["fr-FR", "en-GB"])).toBe("en");
    expect(pickLocale([null])).toBe("en");
  });
});
