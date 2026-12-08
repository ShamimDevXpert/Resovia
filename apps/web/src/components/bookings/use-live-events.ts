"use client";
import { useEffect, useRef, useState } from "react";

export type LiveEvent = {
  topic: string;
  bookingId: string;
  version: number | null;
  actorUserId: string | null;
};

/**
 * Subscribes to the property's booking feed. The browser's EventSource
 * reconnects by itself and resumes from Last-Event-ID, so no event is lost.
 */
export function useLiveEvents(propertyId: string, onEvent: (event: LiveEvent) => void) {
  const handler = useRef(onEvent);
  handler.current = onEvent;
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    const source = new EventSource(`/api/v1/properties/${propertyId}/events`, {
      withCredentials: true,
    });
    source.addEventListener("ready", () => setConnected(true));
    source.addEventListener("booking", (e) => {
      try {
        handler.current(JSON.parse((e as MessageEvent<string>).data) as LiveEvent);
      } catch {
        /* ignore malformed frames */
      }
    });
    source.onerror = () => setConnected(false);
    return () => source.close();
  }, [propertyId]);

  return connected;
}
