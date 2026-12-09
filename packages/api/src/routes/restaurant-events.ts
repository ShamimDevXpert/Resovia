import { latestPropertyEventId, readPropertyEvents } from "@resovia/db";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { moduleGuard } from "../lib/module-guard";
import type { AppEnv } from "../types";

const POLL_MS = 1_500;
const HEARTBEAT_MS = 15_000;
const MAX_STREAM_MS = 55_000;
/** Order changes: POS, kitchen display and the orders list refetch on each. */
const TOPICS = ["restaurant."];

/**
 * Live Restaurant & bar updates over Server-Sent Events, on the property's
 * property_events feed, readable with restaurant:read (waiters, kitchen,
 * cashiers). Each event names the order that changed; the screen refetches
 * what it shows, and the kitchen display chimes on new tickets.
 */
export const restaurantEvents = new Hono<AppEnv>();
restaurantEvents.use(
  "/properties/:propertyId/restaurant/events",
  ...moduleGuard({
    read: "restaurant:read",
    write: "restaurant:write",
    feature: "restaurant",
  }),
);

restaurantEvents.get("/properties/:propertyId/restaurant/events", async (c) => {
  const propertyId = c.req.param("propertyId");
  const header = c.req.header("last-event-id") ?? c.req.query("after");
  const tx = c.var.tx;
  let lastId =
    header && /^\d+$/.test(header)
      ? Number(header)
      : await tx((t) => latestPropertyEventId(t, propertyId));

  c.header("cache-control", "no-store");
  c.header("x-accel-buffering", "no");
  return streamSSE(
    c,
    async (stream) => {
      let open = true;
      stream.onAbort(() => {
        open = false;
      });
      const started = Date.now();
      let lastBeat = started;
      await stream.writeSSE({ event: "ready", data: JSON.stringify({ lastId }), retry: 2_000 });
      while (open && Date.now() - started < MAX_STREAM_MS) {
        const rows = await tx((t) => readPropertyEvents(t, propertyId, lastId));
        for (const row of rows) {
          lastId = row.id;
          if (!TOPICS.some((p) => row.topic.startsWith(p))) continue;
          await stream.writeSSE({
            id: String(row.id),
            event: "restaurant",
            data: JSON.stringify({
              topic: row.topic,
              entityId: row.entityId,
              version: row.version,
              actorUserId: row.actorUserId,
            }),
          });
        }
        if (Date.now() - lastBeat > HEARTBEAT_MS) {
          await stream.writeSSE({ event: "ping", data: "" });
          lastBeat = Date.now();
        }
        await stream.sleep(POLL_MS);
      }
    },
    async (err, stream) => {
      console.error("[api] restaurant events stream", err);
      await stream.writeSSE({ event: "error", data: JSON.stringify({ message: "stream_failed" }) });
    },
  );
});
