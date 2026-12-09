import { latestPropertyEventId, readPropertyEvents } from "@resovia/db";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { moduleGuard } from "../lib/module-guard";
import type { AppEnv } from "../types";

const POLL_MS = 1_500;
const HEARTBEAT_MS = 15_000;
/** Serverless functions are cut off; the browser's EventSource reconnects with Last-Event-ID. */
const MAX_STREAM_MS = 55_000;

/**
 * Live board updates over Server-Sent Events. Every booking write appends a
 * property_events row in its transaction; this stream sends the rows after the
 * client's Last-Event-ID. No third-party service, and nothing is missed across
 * reconnects. Each event carries only the topic, booking id and version: the
 * screen refetches what it shows.
 */
export const bookingEvents = new Hono<AppEnv>();
bookingEvents.use(
  "/properties/:propertyId/events",
  ...moduleGuard({ read: "bookings:read", write: "bookings:write", feature: "bookings" }),
);

bookingEvents.get("/properties/:propertyId/events", async (c) => {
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
          // Chat lines and reviews share the feed; the calendar ignores them.
          if (row.topic.startsWith("chat.") || row.topic.startsWith("review.")) continue;
          await stream.writeSSE({
            id: String(row.id),
            event: "booking",
            data: JSON.stringify({
              topic: row.topic,
              bookingId: row.entityId,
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
      console.error("[api] events stream", err);
      await stream.writeSSE({ event: "error", data: JSON.stringify({ message: "stream_failed" }) });
    },
  );
});
