"use client";
import type {
  HkTaskStatus,
  MaintenancePriority,
  MaintenanceStatus,
} from "@resovia/core/housekeeping";
import type { StatusTone } from "@resovia/ui";
import { useRouter } from "next/navigation";
import * as React from "react";
import type { MessageKey } from "@/i18n";
import type { useT } from "@/i18n/client";
import type { ApiResult } from "../rooms-rates/client-api";

type T = ReturnType<typeof useT>;

export const STATUS_TONE: Record<HkTaskStatus, StatusTone> = {
  pending: "warning",
  assigned: "warning",
  cleaning: "info",
  awaiting_inspection: "accent",
  ready: "success",
  cancelled: "neutral",
};

export const PRIORITY_TONE: Record<MaintenancePriority, StatusTone> = {
  low: "neutral",
  normal: "info",
  high: "warning",
  urgent: "danger",
};

export const TICKET_TONE: Record<MaintenanceStatus, StatusTone> = {
  open: "warning",
  in_progress: "info",
  resolved: "success",
  cancelled: "neutral",
};

/** A failed write as a sentence in the reader's language. */
export const hkError = (t: T, res: Extract<ApiResult<unknown>, { ok: false }>) => {
  const key = `housekeeping.errors.${res.code}` as MessageKey;
  const translated = t(key);
  return translated === key ? res.message : translated;
};

/**
 * Keeps the screen live: listens to the property's housekeeping feed and
 * refreshes the server data (debounced) on every change from anyone.
 */
export function useLiveRefresh(propertyId: string) {
  const router = useRouter();
  const [connected, setConnected] = React.useState(false);
  React.useEffect(() => {
    if (typeof EventSource === "undefined") return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const source = new EventSource(`/api/v1/properties/${propertyId}/housekeeping/events`, {
      withCredentials: true,
    });
    source.addEventListener("ready", () => setConnected(true));
    source.addEventListener("housekeeping", () => {
      clearTimeout(timer);
      timer = setTimeout(() => router.refresh(), 250);
    });
    source.onerror = () => setConnected(false);
    return () => {
      clearTimeout(timer);
      source.close();
    };
  }, [propertyId, router]);
  return connected;
}

export function LiveDot({ connected, t }: { connected: boolean; t: T }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
      <span
        aria-hidden
        className={connected ? "size-2 rounded-full bg-success" : "size-2 rounded-full bg-neutral"}
      />
      {connected ? t("housekeeping.live") : t("housekeeping.offline")}
    </span>
  );
}

export const TextArea = (props: React.ComponentProps<"textarea">) => (
  <textarea
    {...props}
    className="min-h-20 w-full rounded-md border border-input bg-card px-3 py-2 text-sm shadow-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
  />
);
