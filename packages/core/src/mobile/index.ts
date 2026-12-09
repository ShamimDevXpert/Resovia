import type { Feature } from "../entitlements";
import type { HkTaskType } from "../housekeeping";
import type { RoleKey } from "../roles";

/*
 * Shared rules for the Resovia Staff app (apps/mobile) and the server routes it
 * calls: which sections a person sees, self check-in location checks and the
 * text of push notifications.
 */

/* ---------- sections ---------- */

export const STAFF_APP_SECTIONS = [
  "housekeeping",
  "waiter",
  "front_desk",
  "attendance",
  "manager",
] as const;
export type StaffAppSection = (typeof STAFF_APP_SECTIONS)[number];

/** The section each role lands on. Everyone else starts on Attendance. */
const HOME_BY_ROLE: Partial<Record<RoleKey, StaffAppSection>> = {
  owner: "manager",
  manager: "manager",
  hr: "manager",
  front_desk: "front_desk",
  housekeeping: "housekeeping",
  maintenance: "housekeeping",
  restaurant_manager: "waiter",
  waiter: "waiter",
  cashier: "waiter",
};

export type SectionInput = {
  role: RoleKey;
  permissions: readonly string[];
  features: readonly Feature[] | ReadonlySet<Feature>;
};

const hasPerm = (perms: readonly string[], p: string) => perms.includes("*") || perms.includes(p);
const hasFeature = (features: SectionInput["features"], f: Feature) =>
  features instanceof Set ? features.has(f) : (features as readonly Feature[]).includes(f);

/**
 * Sections the person may open, home first. Each needs the plan feature and
 * the same permission the API checks, so a section never shows a 403.
 */
export const staffAppSections = (input: SectionInput): StaffAppSection[] => {
  const { permissions: p, features: f } = input;
  const allowed: Record<StaffAppSection, boolean> = {
    housekeeping: hasFeature(f, "housekeeping") && hasPerm(p, "housekeeping:read"),
    waiter: hasFeature(f, "restaurant") && hasPerm(p, "restaurant:write"),
    front_desk: hasFeature(f, "bookings") && hasPerm(p, "bookings:read"),
    // Self check-in needs only the Team & HR module and a staff profile.
    attendance: hasFeature(f, "staff"),
    manager: hasFeature(f, "staff") && (hasPerm(p, "staff:approve") || hasPerm(p, "staff:write")),
  };
  const list = STAFF_APP_SECTIONS.filter((s) => allowed[s]);
  const home = HOME_BY_ROLE[input.role];
  if (home && list.includes(home)) return [home, ...list.filter((s) => s !== home)];
  return list;
};

/* ---------- location ---------- */

export type GeoPoint = { lat: number; lng: number };
export type Fence = GeoPoint & { radiusM: number };
export type FixedPoint = GeoPoint & { accuracyM: number | null };

export const isGeoPoint = (p: GeoPoint): boolean =>
  Number.isFinite(p.lat) &&
  Number.isFinite(p.lng) &&
  Math.abs(p.lat) <= 90 &&
  Math.abs(p.lng) <= 180;

/** Great-circle distance in metres (haversine, mean Earth radius). */
export const distanceMeters = (a: GeoPoint, b: GeoPoint): number => {
  const R = 6_371_008.8;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
};

/** GPS accuracy counted in the person's favour, capped so a vague fix can't pass from afar. */
export const MAX_ACCURACY_CREDIT_M = 100;

export type FenceResult = {
  /** null: no fence set, or no location sent. */
  inside: boolean | null;
  distanceM: number | null;
};

/**
 * Inside when the distance minus the fix's accuracy (at most 100 m) is within
 * the radius. With no fence the distance is unknown and nothing is judged.
 */
export const checkFence = (fence: Fence | null, point: FixedPoint | null): FenceResult => {
  if (!fence || !point) return { inside: null, distanceM: null };
  const distanceM = Math.round(distanceMeters(fence, point));
  const credit = Math.min(Math.max(point.accuracyM ?? 0, 0), MAX_ACCURACY_CREDIT_M);
  return { inside: distanceM - credit <= fence.radiusM, distanceM };
};

export const OUTSIDE_FENCE_RULES = ["flag", "refuse"] as const;
export type OutsideFenceRule = (typeof OUTSIDE_FENCE_RULES)[number];
export const DEFAULT_FENCE_RADIUS_M = 200;

/* ---------- offline timestamps ---------- */

/** A queued check-in may be replayed up to this long after it happened. */
export const MAX_QUEUED_AGE_MS = 24 * 60 * 60 * 1000;
/** Phone clocks drift: allow a little time in the future. */
export const MAX_CLOCK_SKEW_MS = 2 * 60 * 1000;

export type ClientTimeDecision = "ok" | "future" | "too_old";

/**
 * The time a check-in happened on the phone (it may reach the server later,
 * from the offline queue). Refuses times in the future or older than a day.
 */
export const judgeClientTime = (at: Date, now: Date): ClientTimeDecision => {
  const diff = now.getTime() - at.getTime();
  if (diff < -MAX_CLOCK_SKEW_MS) return "future";
  if (diff > MAX_QUEUED_AGE_MS) return "too_old";
  return "ok";
};

/* ---------- push notifications ---------- */

export const PUSH_KINDS = [
  "hk_task_assigned",
  "hk_inspection_failed",
  "staff_leave_requested",
  "staff_correction_requested",
] as const;
export type PushKind = (typeof PUSH_KINDS)[number];
export type PushLocale = "en" | "bn";
export type PushParams = Record<string, string | number>;

const TEXTS: Record<PushKind, Record<PushLocale, { title: string; body: string }>> = {
  hk_task_assigned: {
    en: { title: "Room {room}: {task}", body: "Assigned to you. Due {due}." },
    bn: { title: "রুম {room}: {task}", body: "আপনাকে দেওয়া হয়েছে। সময় {due}।" },
  },
  hk_inspection_failed: {
    en: { title: "Room {room} needs redoing", body: "{note}" },
    bn: { title: "রুম {room} আবার করতে হবে", body: "{note}" },
  },
  staff_leave_requested: {
    en: { title: "Leave request", body: "{name} asked for {days} day(s) of {type}." },
    bn: { title: "ছুটির আবেদন", body: "{name} {days} দিনের {type} চেয়েছেন।" },
  },
  staff_correction_requested: {
    en: { title: "Attendance correction", body: "{name} asked to correct {date}." },
    bn: { title: "হাজিরা সংশোধন", body: "{name} {date} তারিখ সংশোধন চেয়েছেন।" },
  },
};

const HK_TASK_NAMES: Record<HkTaskType, Record<PushLocale, string>> = {
  checkout: { en: "Check-out clean", bn: "চেক-আউট পরিষ্কার" },
  stay_over: { en: "Stay-over clean", bn: "স্টে-ওভার পরিষ্কার" },
  deep_clean: { en: "Deep clean", bn: "ডিপ ক্লিন" },
  touch_up: { en: "Touch-up", bn: "টাচ-আপ" },
};

/** Localised name of a housekeeping task type for a notification. */
export const hkTaskName = (type: HkTaskType, locale: PushLocale): string =>
  HK_TASK_NAMES[type][locale];

const fill = (template: string, params: PushParams) =>
  template.replace(/\{(\w+)\}/g, (_, k: string) => String(params[k] ?? "")).trim();

/** Title and body of a notification in the device's language. Bodies are capped at 178 chars. */
export const pushText = (
  kind: PushKind,
  params: PushParams,
  locale: PushLocale = "en",
): { title: string; body: string } => {
  const t = TEXTS[kind][locale] ?? TEXTS[kind].en;
  // The outbox stores the task type; the name is chosen per phone language.
  const task = params.task;
  const filled =
    typeof task === "string" && task in HK_TASK_NAMES
      ? { ...params, task: hkTaskName(task as HkTaskType, locale) }
      : params;
  const body = fill(t.body, filled);
  return {
    title: fill(t.title, filled),
    body: body.length > 178 ? `${body.slice(0, 177)}…` : body,
  };
};

/** Expo push tokens look like ExponentPushToken[xxxx] (or ExpoPushToken[xxxx]). */
export const isExpoPushToken = (token: string): boolean =>
  /^Expo(nent)?PushToken\[[^\]]{8,}\]$/.test(token);
