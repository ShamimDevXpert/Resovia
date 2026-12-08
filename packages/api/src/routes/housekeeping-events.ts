import { latestPropertyEventId, readPropertyEvents } from "@resovia/db";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { moduleGuard } from "../lib/module-guard";
import type { AppEnv } from "../types";

const POLL_MS = 1_500;
const HEARTBEAT_MS = 15_000;
const MAX_STREAM_MS = 55_000;
/** Topics the Housekeeping screens react to: their own, plus arrivals and departures. */
const TOPICS = ["housekeeping.", "maintenance.", "booking."];

/**
 * Live Housekeeping updates over Server-Sent Events, on the same
 * property_events feed as the booking board but readable with
 * housekeeping:read. Each event names a topic and an entity; the screen
 * refetches what it shows.
 */
export const housekeepingEvents = new Hono<AppEnv>();
housekeepingEvents.use(
  "/properties/:propertyId/housekeeping/events",
  ...moduleGuard({
    read: "housekeeping:read",
    write: "housekeeping:write",
    feature: "housekeeping",
  }),
);

housekeepingEvents.get("/properties/:propertyId/housekeeping/events", async (c) => {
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
            event: "housekeeping",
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
      console.error("[api] housekeeping events stream", err);
      await stream.writeSSE({ event: "error", data: JSON.stringify({ message: "stream_failed" }) });
    },
  );
});
