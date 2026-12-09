import { createHash, timingSafeEqual } from "node:crypto";
import { OpenAPIHono } from "@hono/zod-openapi";
import { deliverAll } from "../jobs/messages";
import { ApiError } from "../lib/errors";
import type { AppEnv } from "../types";

const digest = (v: string) => createHash("sha256").update(v).digest();

/**
 * Guest messages without Inngest: an outside scheduler (cron, Vercel Cron)
 * POSTs here every few minutes with header x-cron-secret = MESSAGES_CRON_SECRET.
 */
export const messagesCron = new OpenAPIHono<AppEnv>();
messagesCron.post("/cron/messages", async (c) => {
  const secret = process.env.MESSAGES_CRON_SECRET;
  const given = c.req.header("x-cron-secret");
  const byCron = Boolean(secret && given) && timingSafeEqual(digest(given!), digest(secret!));
  if (!byCron && !c.get("user")?.isPlatformAdmin) {
    throw new ApiError(404, "not_found", "No such endpoint.");
  }
  return c.json(await deliverAll(), 200);
});
