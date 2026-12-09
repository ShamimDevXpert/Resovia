import { describe, expect, it } from "vitest";
import { featuresFor } from "../entitlements";
import { ROLE_PERMISSIONS, type RoleKey } from "../roles";
import {
  checkFence,
  distanceMeters,
  hkTaskName,
  isExpoPushToken,
  isGeoPoint,
  judgeClientTime,
  pushText,
  staffAppSections,
} from "./index";

const ultra = featuresFor({ planCode: "ultra", customFeatures: [] });
const starter = featuresFor({ planCode: "starter", customFeatures: [] });
const pos = featuresFor({ planCode: "pos", customFeatures: [] });
const sections = (role: RoleKey, features = ultra) =>
  staffAppSections({ role, permissions: ROLE_PERMISSIONS[role], features });

describe("staffAppSections", () => {
  it("puts each role's work first", () => {
    expect(sections("housekeeping")[0]).toBe("housekeeping");
    expect(sections("maintenance")[0]).toBe("housekeeping");
    expect(sections("waiter")[0]).toBe("waiter");
    expect(sections("front_desk")[0]).toBe("front_desk");
    expect(sections("manager")[0]).toBe("manager");
    expect(sections("owner")[0]).toBe("manager");
  });

  it("only shows what the role may open", () => {
    expect(sections("housekeeping")).toEqual(["housekeeping", "attendance"]);
    expect(sections("waiter")).toEqual(["waiter", "attendance"]);
    expect(sections("front_desk")).toEqual(["front_desk", "housekeeping", "attendance"]);
    expect(sections("kitchen")).toEqual(["attendance"]);
    expect(sections("owner")).toEqual([
      "manager",
      "housekeeping",
      "waiter",
      "front_desk",
      "attendance",
    ]);
  });

  it("follows the plan: no Team & HR on Starter, no rooms on POS", () => {
    expect(sections("owner", starter)).toEqual(["housekeeping", "front_desk"]);
    expect(sections("housekeeping", starter)).toEqual(["housekeeping"]);
    expect(sections("owner", pos)).toEqual(["manager", "waiter", "attendance"]);
  });

  it("accepts features as an array", () => {
    expect(
      staffAppSections({ role: "waiter", permissions: ["*"], features: ["restaurant"] }),
    ).toEqual(["waiter"]);
  });
});

describe("location", () => {
  const dhaka = { lat: 23.8103, lng: 90.4125 };
  it("measures distance in metres", () => {
    expect(distanceMeters(dhaka, dhaka)).toBe(0);
    // 0.001 degrees of latitude is about 111 m.
    expect(Math.round(distanceMeters(dhaka, { lat: 23.8113, lng: 90.4125 }))).toBe(111);
    // Dhaka to Cox's Bazar is roughly 300 km as the crow flies.
    const cox = { lat: 21.4272, lng: 92.0058 };
    expect(distanceMeters(dhaka, cox) / 1000).toBeGreaterThan(280);
    expect(distanceMeters(dhaka, cox) / 1000).toBeLessThan(320);
  });

  it("judges the fence with capped accuracy credit", () => {
    const fence = { ...dhaka, radiusM: 100 };
    const at = (m: number, accuracyM: number | null) => ({
      lat: dhaka.lat + m / 111_195,
      lng: dhaka.lng,
      accuracyM,
    });
    expect(checkFence(fence, at(50, 10))).toEqual({ inside: true, distanceM: 50 });
    expect(checkFence(fence, at(150, 10)).inside).toBe(false);
    expect(checkFence(fence, at(150, 60)).inside).toBe(true);
    // A 5 km "accuracy" only earns 100 m of credit.
    expect(checkFence(fence, at(250, 5000)).inside).toBe(false);
    expect(checkFence(null, at(10, 5))).toEqual({ inside: null, distanceM: null });
    expect(checkFence(fence, null)).toEqual({ inside: null, distanceM: null });
  });

  it("validates points", () => {
    expect(isGeoPoint(dhaka)).toBe(true);
    expect(isGeoPoint({ lat: 91, lng: 0 })).toBe(false);
    expect(isGeoPoint({ lat: Number.NaN, lng: 0 })).toBe(false);
  });
});

describe("judgeClientTime", () => {
  const now = new Date("2026-12-09T08:00:00Z");
  it("accepts recent and queued times, refuses future and stale", () => {
    expect(judgeClientTime(now, now)).toBe("ok");
    expect(judgeClientTime(new Date("2026-12-09T08:01:00Z"), now)).toBe("ok");
    expect(judgeClientTime(new Date("2026-12-09T08:05:00Z"), now)).toBe("future");
    expect(judgeClientTime(new Date("2026-12-08T09:00:00Z"), now)).toBe("ok");
    expect(judgeClientTime(new Date("2026-12-08T07:59:00Z"), now)).toBe("too_old");
  });
});

describe("push text", () => {
  it("fills English and Bangla templates", () => {
    expect(
      pushText(
        "hk_task_assigned",
        { room: "204", task: hkTaskName("checkout", "en"), due: "14:00" },
        "en",
      ),
    ).toEqual({ title: "Room 204: Check-out clean", body: "Assigned to you. Due 14:00." });
    expect(
      pushText("hk_task_assigned", { room: "101", task: "stay_over", due: "11:00" }, "bn"),
    ).toEqual({ title: "রুম 101: স্টে-ওভার পরিষ্কার", body: "আপনাকে দেওয়া হয়েছে। সময় 11:00।" });
    expect(
      pushText("hk_inspection_failed", { room: "204", note: "Bathroom mirror" }, "bn").title,
    ).toBe("রুম 204 আবার করতে হবে");
  });

  it("caps long bodies", () => {
    const body = pushText("hk_inspection_failed", { room: "1", note: "x".repeat(400) }).body;
    expect(body.length).toBe(178);
    expect(body.endsWith("…")).toBe(true);
  });

  it("recognises Expo push tokens", () => {
    expect(isExpoPushToken("ExponentPushToken[abcdefghijk]")).toBe(true);
    expect(isExpoPushToken("ExpoPushToken[abcdefghijk]")).toBe(true);
    expect(isExpoPushToken("fcm:abc")).toBe(false);
  });
});
