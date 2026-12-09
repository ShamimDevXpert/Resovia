import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import type { Permission } from "@resovia/core";
import { isAuditTime } from "@resovia/core/night-audit";
import { isIsoDate } from "@resovia/core/rates";
import {
  REPORT_KINDS,
  reportRange,
  ReportRangeError,
  type ReportKind,
} from "@resovia/core/reports";
import {
  getAuditStatus,
  getCashboxReport,
  getDashboard,
  getOccupancyReport,
  getPaymentsReport,
  getPosItemsReport,
  getRevenueReport,
  NightAuditError,
  ReportError,
  updateAuditSettings,
  type Tx,
} from "@resovia/db";
import type { Context } from "hono";
import { emailDailyReport, performNightAudit } from "../jobs/night-audit";
import { ApiError } from "../lib/errors";
import { moduleGuard } from "../lib/module-guard";
import { csvFileName, reportToCsv, type ReportData } from "../lib/report-csv";
import type { AppEnv } from "../types";
import { errorResponses } from "./schemas";

/*
 * Dashboard, reports v1 and the night audit (Phase 7).
 */

const IsoDate = z
  .string()
  .refine(isIsoDate, "Use a YYYY-MM-DD date")
  .openapi({ example: "2026-11-10" });
const pathParam = (name: string) => z.uuid().openapi({ param: { name, in: "path" } });
const PropertyParams = z.object({ propertyId: pathParam("propertyId") });
const ReportParams = PropertyParams.extend({
  report: z.enum(REPORT_KINDS).openapi({ param: { name: "report", in: "path" } }),
});
const View = (name: string) => z.any().openapi(name);
const ok = <T extends z.ZodType>(schema: T, description = "OK") => ({
  content: { "application/json": { schema } },
  description,
});
const body = <T extends z.ZodType>(schema: T) => ({
  body: { content: { "application/json": { schema } }, required: true },
});

const STATUS: Record<string, 404 | 409 | 422> = {
  not_found: 404,
  not_due: 409,
  in_progress: 409,
  invalid_request: 422,
};
const run = async <T>(fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof NightAuditError) {
      throw new ApiError(STATUS[err.code] ?? 422, err.code, err.message, err.details);
    }
    if (err instanceof ReportError)
      throw new ApiError(STATUS[err.code] ?? 422, err.code, err.message);
    if (err instanceof ReportRangeError) throw new ApiError(422, "invalid_request", err.message);
    throw err;
  }
};

const can = (c: Context<AppEnv>, permission: Permission) => {
  const p = c.get("tenant").permissions;
  return p.includes("*") || p.includes(permission);
};

export const insights = new OpenAPIHono<AppEnv>();

const P = "/properties/:propertyId";
insights.use(
  `${P}/dashboard`,
  ...moduleGuard({ read: "dashboard:read", write: "dashboard:read", feature: "dashboard" }),
);
for (const path of [`${P}/reports/:report`, `${P}/reports/:report/csv`]) {
  insights.use(
    path,
    ...moduleGuard({ read: "reports:read", write: "reports:read", feature: "reports" }),
  );
}
for (const path of [`${P}/night-audit`, `${P}/night-audit/run`, `${P}/night-audit/settings`]) {
  insights.use(
    path,
    ...moduleGuard({ read: "reports:read", write: "night_audit:run", feature: "dashboard" }),
  );
}

/* ---------- dashboard ---------- */

insights.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/dashboard",
    tags: ["Dashboard"],
    summary:
      "Today at a glance: priorities, arrivals, departures, in-house, occupancy, revenue, arriving list, restaurant and booking summary",
    request: { params: PropertyParams },
    responses: { 200: ok(View("Dashboard")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const features = c.get("tenant").features;
    const sections = {
      hotel: features.has("bookings") && can(c, "bookings:read"),
      restaurant: features.has("restaurant") && can(c, "restaurant:read"),
      money: can(c, "payments:read") || can(c, "reports:read") || can(c, "cashbox:read"),
      inventory: features.has("inventory") && can(c, "inventory:read"),
    };
    const data = await run(() => c.var.tx((tx) => getDashboard(tx, { propertyId, sections })));
    return c.json({ ...data, user: { name: c.get("user")?.name ?? "" } }, 200);
  },
);

/* ---------- reports ---------- */

const ReportQuery = z.object({
  from: IsoDate,
  to: IsoDate,
  outletId: z.uuid().optional(),
});

const loadReport = (
  tx: Tx,
  kind: ReportKind,
  input: { propertyId: string; from: string; to: string; outletId?: string },
): Promise<ReportData> => {
  switch (kind) {
    case "occupancy":
      return getOccupancyReport(tx, input).then((data) => ({ kind, data }));
    case "revenue":
      return getRevenueReport(tx, input).then((data) => ({ kind, data }));
    case "payments":
      return getPaymentsReport(tx, input).then((data) => ({ kind, data }));
    case "cashbox":
      return getCashboxReport(tx, input).then((data) => ({ kind, data }));
    case "pos-items":
      return getPosItemsReport(tx, input).then((data) => ({ kind, data }));
  }
};

const reportInput = (
  c: Context<AppEnv>,
  kind: ReportKind,
  q: z.infer<typeof ReportQuery>,
  propertyId: string,
) => {
  const features = c.get("tenant").features;
  if (kind === "pos-items" && !features.has("restaurant")) {
    throw new ApiError(402, "feature_locked", "Restaurant & bar is not in your plan.");
  }
  if ((kind === "occupancy" || kind === "revenue") && !features.has("bookings")) {
    throw new ApiError(402, "feature_locked", "Room reports need the hotel modules.");
  }
  const { from, to } = run_sync(() => reportRange(q.from, q.to));
  return { propertyId, from, to, outletId: q.outletId };
};
const run_sync = <T>(fn: () => T): T => {
  try {
    return fn();
  } catch (err) {
    if (err instanceof ReportRangeError) throw new ApiError(422, "invalid_request", err.message);
    throw err;
  }
};

insights.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/reports/{report}",
    tags: ["Reports"],
    summary:
      "A report between two business dates (inclusive): occupancy (with ADR and RevPAR), revenue, payments, cashbox or pos-items",
    request: { params: ReportParams, query: ReportQuery },
    responses: { 200: ok(View("Report")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, report } = c.req.valid("param");
    const input = reportInput(c, report, c.req.valid("query"), propertyId);
    const res = await run(() => c.var.tx((tx) => loadReport(tx, report, input)));
    return c.json(res.data, 200);
  },
);

insights.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/reports/{report}/csv",
    tags: ["Reports"],
    summary: "The same report as a CSV download (UTF-8 with BOM; amounts in Taka)",
    request: {
      params: ReportParams,
      query: ReportQuery.extend({ lang: z.enum(["en", "bn"]).optional() }),
    },
    responses: {
      200: { content: { "text/csv": { schema: z.string() } }, description: "CSV file" },
      ...errorResponses,
    },
  }),
  async (c) => {
    const { propertyId, report } = c.req.valid("param");
    const q = c.req.valid("query");
    const input = reportInput(c, report, q, propertyId);
    const res = await run(() => c.var.tx((tx) => loadReport(tx, report, input)));
    const lang = q.lang ?? (c.get("user")?.locale === "bn" ? "bn" : "en");
    return c.body(reportToCsv(res, lang), 200, {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${csvFileName(report, input.from, input.to)}"`,
      "cache-control": "no-store",
    });
  },
);

/* ---------- night audit ---------- */

insights.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/night-audit",
    tags: ["Night audit"],
    summary: "Open business date, the next date to close and when, settings and the last 30 runs",
    request: { params: PropertyParams },
    responses: { 200: ok(View("NightAuditStatus")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    return c.json(await run(() => c.var.tx((tx) => getAuditStatus(tx, propertyId))), 200);
  },
);

insights.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/night-audit/run",
    tags: ["Night audit"],
    summary:
      "Run the night audit now for the date that is due (the scheduler does this on its own). Safe to repeat: a closed date returns its first result.",
    request: {
      params: PropertyParams,
      ...body(z.object({ businessDate: IsoDate.optional() }).openapi("NightAuditRun")),
    },
    responses: { 200: ok(View("NightAuditResult")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const { businessDate } = c.req.valid("json");
    const t = c.get("tenant");
    const result = await run(() =>
      performNightAudit({
        tenantId: t.tenantId,
        propertyId,
        trigger: "manual",
        userId: t.userId,
        businessDate,
      }),
    );
    const email = await emailDailyReport({
      tenantId: t.tenantId,
      propertyId,
      runId: result.runId,
    }).catch((err: unknown) => {
      console.error("[night-audit] daily report email failed", err);
      return { sent: 0, skipped: "error" as const };
    });
    c.set("audit", {
      action: "night_audit.run",
      entity: "night_audit_run",
      entityId: result.runId,
      after: { outcome: result.outcome, businessDate: result.summary.businessDate },
    });
    return c.json({ ...result, email }, 200);
  },
);

insights.openapi(
  createRoute({
    method: "patch",
    path: "/properties/{propertyId}/night-audit/settings",
    tags: ["Night audit"],
    summary:
      "Change when the audit runs (local 24-hour time) and whether owners get the daily report email",
    request: {
      params: PropertyParams,
      ...body(
        z
          .object({
            auditTime: z.string().refine(isAuditTime, "Use a 24-hour time like 02:00").optional(),
            dailyReportEmail: z.boolean().optional(),
          })
          .openapi("NightAuditSettings"),
      ),
    },
    responses: { 200: ok(View("NightAuditSettingsResult")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const input = c.req.valid("json");
    const res = await run(() => c.var.tx((tx) => updateAuditSettings(tx, propertyId, input)));
    c.set("audit", {
      action: "night_audit.settings",
      entity: "property",
      entityId: propertyId,
      after: res,
    });
    return c.json(res, 200);
  },
);
