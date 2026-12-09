import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { isExpoPushToken, OUTSIDE_FENCE_RULES } from "@resovia/core/mobile";
import { isIsoDate } from "@resovia/core/rates";
import {
  getMyAttendance,
  getSelfCheckSettings,
  listDeskDay,
  propertyToday,
  registerPushDevice,
  removePushDevice,
  selfCheck,
  setSelfCheckSettings,
  StaffError,
  type StaffActor,
} from "@resovia/db";
import type { Context } from "hono";
import { createHash, timingSafeEqual } from "node:crypto";
import { ApiError } from "../lib/errors";
import { moduleGuard } from "../lib/module-guard";
import { deliverAllPendingPush } from "../lib/push";
import { guard } from "../middleware";
import type { AppEnv } from "../types";
import { errorResponses } from "./schemas";

/*
 * Routes the Resovia Staff app needs beyond the web app's: push device
 * registration, self check-in and the front desk's day. Everything else the
 * app calls is the same /api/v1 the web app uses.
 */

export const mobile = new OpenAPIHono<AppEnv>();

const pathParam = (name: string) => z.uuid().openapi({ param: { name, in: "path" } });
const PropertyParams = z.object({ propertyId: pathParam("propertyId") });
const IsoDate = z.string().refine(isIsoDate, "Use a YYYY-MM-DD date");
const View = (name: string) => z.any().openapi(name);
const ok = <T extends z.ZodType>(schema: T, description = "OK") => ({
  content: { "application/json": { schema } },
  description,
});
const body = <T extends z.ZodType>(schema: T) => ({
  body: { content: { "application/json": { schema } }, required: true },
});

/* ---------- push devices ---------- */

mobile.use("/me/push-devices", ...guard());
mobile.use("/me/push-devices/remove", ...guard());

const DeviceBody = z
  .object({
    token: z
      .string()
      .min(10)
      .max(300)
      .refine(isExpoPushToken, "Send an Expo push token (ExponentPushToken[…])"),
    platform: z.enum(["ios", "android", "web"]),
    locale: z.enum(["en", "bn"]).default("en"),
    appVersion: z.string().max(40).nullish(),
  })
  .openapi("PushDevice");

mobile.openapi(
  createRoute({
    method: "post",
    path: "/me/push-devices",
    tags: ["Staff app"],
    summary: "Register this phone for push notifications in the current business",
    request: body(DeviceBody),
    responses: { 200: ok(z.object({ id: z.uuid() })), ...errorResponses },
  }),
  async (c) => {
    const input = c.req.valid("json");
    const t = c.get("tenant");
    const row = await c.var.tx((tx) =>
      registerPushDevice(tx, { tenantId: t.tenantId, userId: t.userId }, input),
    );
    c.set("audit", {
      action: "push.device_register",
      entity: "push_device",
      entityId: row.id,
      after: { platform: row.platform, locale: row.locale, appVersion: row.appVersion },
    });
    return c.json({ id: row.id }, 200);
  },
);

mobile.openapi(
  createRoute({
    method: "post",
    path: "/me/push-devices/remove",
    tags: ["Staff app"],
    summary: "Stop notifications to this phone (on sign-out)",
    request: body(z.object({ token: z.string().min(10).max(300) }).openapi("PushDeviceRemove")),
    responses: { 200: ok(z.object({ removed: z.number().int() })), ...errorResponses },
  }),
  async (c) => {
    const { token } = c.req.valid("json");
    const t = c.get("tenant");
    const removed = await c.var.tx((tx) => removePushDevice(tx, t.userId, token));
    c.set("audit", { action: "push.device_remove", entity: "push_device", after: { removed } });
    return c.json({ removed }, 200);
  },
);

/* ---------- self check-in ---------- */

const STATUS: Partial<Record<StaffError["code"], 403 | 404 | 409 | 422>> = {
  not_found: 404,
  invalid_request: 422,
  duplicate: 409,
  self_check_in_off: 403,
  no_profile: 404,
  location_required: 422,
  outside_fence: 403,
  already_checked_in: 409,
  not_checked_in: 409,
  day_marked: 409,
};

const run = async <T>(fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof StaffError) {
      throw new ApiError(STATUS[err.code] ?? 422, err.code, err.message, err.details);
    }
    throw err;
  }
};

const actorOf = (c: Context<AppEnv>): StaffActor => {
  const t = c.get("tenant");
  const perms = t.permissions as readonly string[];
  return {
    tenantId: t.tenantId,
    userId: t.userId,
    canApprove: perms.includes("*") || perms.includes("staff:approve"),
    canPayroll: perms.includes("*") || perms.includes("staff:payroll"),
    isOwner: perms.includes("*"),
    fullHrFeature: t.features.has("hr_full"),
  };
};

// Any member with a staff profile may check themselves in: no staff:* permission needed.
for (const path of ["/staff/me", "/staff/me/check-in", "/staff/me/check-out"]) {
  mobile.use(`/properties/:propertyId${path}`, ...guard({ feature: "staff" }));
}
mobile.use(
  "/properties/:propertyId/staff/self-check-in",
  ...moduleGuard({ read: "staff:read", write: "staff:approve", feature: "staff" }),
);

mobile.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/staff/me",
    tags: ["Staff app"],
    summary: "My attendance: today, the open check-in, the last 7 days and the property's rules",
    request: { params: PropertyParams },
    responses: { 200: ok(View("MyAttendance")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    return c.json(
      await run(() => c.var.tx((tx) => getMyAttendance(tx, actorOf(c), propertyId))),
      200,
    );
  },
);

const CheckBody = z
  .object({
    /** When the button was pressed on the phone (ISO); the offline queue sends it later. */
    at: z.iso.datetime({ offset: true }).optional(),
    location: z
      .object({
        lat: z.number().min(-90).max(90),
        lng: z.number().min(-180).max(180),
        accuracyM: z.number().min(0).max(100_000).nullish(),
      })
      .nullable(),
    queued: z.boolean().optional(),
  })
  .openapi("SelfCheck");

for (const action of ["in", "out"] as const) {
  mobile.openapi(
    createRoute({
      method: "post",
      path: `/properties/{propertyId}/staff/me/check-${action}`,
      tags: ["Staff app"],
      summary:
        action === "in"
          ? "Check myself in with the phone's location (Idempotency-Key required)"
          : "Check myself out (closes the open check-in, also yesterday's night shift)",
      request: {
        params: PropertyParams,
        headers: z.object({ "idempotency-key": z.string().min(8).max(200) }),
        ...body(CheckBody),
      },
      responses: { 200: ok(View("SelfCheckResult")), ...errorResponses },
    }),
    async (c) => {
      const { propertyId } = c.req.valid("param");
      const input = c.req.valid("json");
      const res = await run(() =>
        c.var.tx((tx) =>
          selfCheck(tx, actorOf(c), propertyId, {
            action,
            at: input.at ? new Date(input.at) : undefined,
            location: input.location
              ? {
                  lat: input.location.lat,
                  lng: input.location.lng,
                  accuracyM: input.location.accuracyM ?? null,
                }
              : null,
            queued: input.queued,
          }),
        ),
      );
      c.set("audit", {
        action: `staff.self_check_${action}`,
        entity: "attendance",
        entityId: res.recordId,
        after: res,
      });
      return c.json(res, 200);
    },
  );
}

const SettingsBody = z
  .object({
    selfCheckIn: z.boolean().optional(),
    fence: z
      .object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) })
      .nullable()
      .optional(),
    radiusM: z.number().int().min(25).max(5000).optional(),
    outsideFence: z.enum(OUTSIDE_FENCE_RULES).optional(),
    requireLocation: z.boolean().optional(),
  })
  .openapi("SelfCheckSettings");

mobile.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/staff/self-check-in",
    tags: ["Staff app"],
    summary: "Self check-in rules: on or off, the fence and what happens outside it",
    request: { params: PropertyParams },
    responses: { 200: ok(View("SelfCheckSettingsView")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    return c.json(await c.var.tx((tx) => getSelfCheckSettings(tx, propertyId)), 200);
  },
);

mobile.openapi(
  createRoute({
    method: "put",
    path: "/properties/{propertyId}/staff/self-check-in",
    tags: ["Staff app"],
    summary: "Change the self check-in rules (staff:approve)",
    request: { params: PropertyParams, ...body(SettingsBody) },
    responses: { 200: ok(View("SelfCheckSettingsView")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const input = c.req.valid("json");
    const before = await c.var.tx((tx) => getSelfCheckSettings(tx, propertyId));
    const after = await run(() =>
      c.var.tx((tx) => setSelfCheckSettings(tx, actorOf(c), propertyId, input)),
    );
    c.set("audit", { action: "staff.self_check_settings", entity: "hr_settings", before, after });
    return c.json(after, 200);
  },
);

/* ---------- front desk day ---------- */

mobile.use(
  "/properties/:propertyId/front-desk/today",
  ...moduleGuard({ read: "bookings:read", write: "bookings:write", feature: "bookings" }),
);

mobile.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/front-desk/today",
    tags: ["Staff app"],
    summary: "Arrivals, departures and in-house guests for a date (default: the property's today)",
    request: { params: PropertyParams, query: z.object({ date: IsoDate.optional() }) },
    responses: { 200: ok(View("DeskDay")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const { date } = c.req.valid("query");
    const day = await c.var.tx(async (tx) =>
      listDeskDay(tx, propertyId, date ?? (await propertyToday(tx, propertyId))),
    );
    return c.json(day, 200);
  },
);

/* ---------- push cron ---------- */

const digest = (s: string) => createHash("sha256").update(s).digest();

/**
 * Deliver every waiting notification (retries included). Called every minute
 * by Inngest, or by any scheduler with header x-cron-secret = PUSH_CRON_SECRET.
 */
export const pushCron = new OpenAPIHono<AppEnv>();
pushCron.post("/cron/push", async (c) => {
  const secret = process.env.PUSH_CRON_SECRET;
  const given = c.req.header("x-cron-secret");
  const byCron = Boolean(secret && given) && timingSafeEqual(digest(given!), digest(secret!));
  if (!byCron && !c.get("user")?.isPlatformAdmin) {
    throw new ApiError(404, "not_found", "No such endpoint.");
  }
  return c.json(await deliverAllPendingPush(), 200);
});
