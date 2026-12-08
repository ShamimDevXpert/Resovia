import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { getDb } from "@resovia/db";
import { sql } from "drizzle-orm";
import type { AppEnv } from "../types";

const HealthSchema = z
  .object({
    status: z.enum(["ok", "degraded"]),
    db: z.enum(["ok", "down"]),
    version: z.string(),
    time: z.string(),
  })
  .openapi("Health");

const route = createRoute({
  method: "get",
  path: "/health",
  tags: ["System"],
  summary: "Liveness and database check",
  responses: {
    200: { content: { "application/json": { schema: HealthSchema } }, description: "Healthy" },
    503: {
      content: { "application/json": { schema: HealthSchema } },
      description: "Database unreachable",
    },
  },
});

export const health = new OpenAPIHono<AppEnv>().openapi(route, async (c) => {
  let db: "ok" | "down" = "ok";
  try {
    await getDb().execute(sql`select 1`);
  } catch {
    db = "down";
  }
  const body = {
    status: db === "ok" ? ("ok" as const) : ("degraded" as const),
    db,
    version: process.env.APP_VERSION ?? "0.0.0",
    time: new Date().toISOString(),
  };
  return db === "ok" ? c.json(body, 200) : c.json(body, 503);
});
