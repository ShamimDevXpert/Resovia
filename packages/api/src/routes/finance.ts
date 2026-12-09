import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { pnlCsvRows } from "@resovia/core/finance";
import { toCsv } from "@resovia/core/reports";
import { getProfitAndLoss } from "@resovia/db";
import { moduleGuard } from "../lib/module-guard";
import { ok, PropertyParams, runOps, View } from "../lib/ops";
import type { AppEnv } from "../types";
import { errorResponses } from "./schemas";

export const finance = new OpenAPIHono<AppEnv>();

const P = "/properties/:propertyId/finance";
for (const path of [`${P}/pnl`, `${P}/pnl/csv`])
  finance.use(
    path,
    ...moduleGuard({ read: "finance:read", write: "finance:write", feature: "finance" }),
  );

const Query = z.object({ year: z.coerce.number().int().min(2000).max(2100).optional() });

finance.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/finance/pnl",
    tags: ["Finance"],
    summary: "Profit and loss by month for a year (this year by default)",
    request: { params: PropertyParams, query: Query },
    responses: { 200: ok(View("ProfitAndLoss")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const { year } = c.req.valid("query");
    const data = await runOps(() =>
      c.var.tx((tx) =>
        getProfitAndLoss(tx, { propertyId, year: year ?? new Date().getFullYear() }),
      ),
    );
    return c.json(data, 200);
  },
);

finance.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/finance/pnl/csv",
    tags: ["Finance"],
    summary: "The same profit and loss as a CSV download (UTF-8 with BOM; amounts in Taka)",
    request: {
      params: PropertyParams,
      query: Query.extend({ lang: z.enum(["en", "bn"]).optional() }),
    },
    responses: {
      200: { content: { "text/csv": { schema: z.string() } }, description: "CSV file" },
      ...errorResponses,
    },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const q = c.req.valid("query");
    const year = q.year ?? new Date().getFullYear();
    const data = await runOps(() => c.var.tx((tx) => getProfitAndLoss(tx, { propertyId, year })));
    const lang = q.lang ?? (c.get("user")?.locale === "bn" ? "bn" : "en");
    return c.body(toCsv(pnlCsvRows(data, lang)), 200, {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="profit-and-loss-${year}.csv"`,
      "cache-control": "no-store",
    });
  },
);
