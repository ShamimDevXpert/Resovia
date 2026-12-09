"use client";
import { formatTaka } from "@resovia/core/money";
import {
  KDS_STATUS_LABELS,
  ORDER_STATUS_LABELS,
  ORDER_TYPE_LABELS,
  SETTLE_METHOD_LABELS,
  TABLE_STATE_LABELS,
  type KdsStatus,
  type OrderStatus,
  type OrderType,
  type SettleMethod,
  type TableState,
} from "@resovia/core/restaurant";
import { Input, NativeSelect, type StatusTone } from "@resovia/ui";
import { BedDoubleIcon, ShoppingBagIcon, UtensilsCrossedIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import type { MessageKey } from "@/i18n";
import { useLocale, type useT } from "@/i18n/client";
import type { ApiResult } from "../rooms-rates/client-api";
import { Field } from "../rooms-rates/form";
import type { Approver } from "./types";

type T = ReturnType<typeof useT>;
export type Locale = "en" | "bn";

export const money = (paisa: number, locale: Locale) =>
  formatTaka(paisa, { bangla: locale === "bn" });

export const pct = (bps: number) => `${bps % 100 === 0 ? bps / 100 : (bps / 100).toFixed(2)}%`;

export const TABLE_TONE: Record<TableState, StatusTone> = {
  free: "success",
  queued: "neutral",
  preparing: "info",
  served: "accent",
  needs_approval: "warning",
  closed: "neutral",
};
export const KDS_TONE: Record<KdsStatus, StatusTone> = {
  queued: "neutral",
  preparing: "info",
  ready: "success",
  served: "accent",
  void: "danger",
};
export const ORDER_TONE: Record<OrderStatus, StatusTone> = {
  needs_approval: "warning",
  open: "info",
  settled: "success",
  void: "neutral",
};

export const tableLabel = (s: TableState, l: Locale) => TABLE_STATE_LABELS[s][l];
export const kdsLabel = (s: KdsStatus, l: Locale) => KDS_STATUS_LABELS[s][l];
export const orderStatusLabel = (s: OrderStatus, l: Locale) => ORDER_STATUS_LABELS[s][l];
export const typeLabel = (s: OrderType, l: Locale) => ORDER_TYPE_LABELS[s][l];
export const methodLabel = (s: SettleMethod, l: Locale) => SETTLE_METHOD_LABELS[s][l];

export const TYPE_ICON: Record<OrderType, React.ComponentType<{ className?: string }>> = {
  dine_in: UtensilsCrossedIcon,
  room_service: BedDoubleIcon,
  takeaway: ShoppingBagIcon,
};

/** A dish name in the reader's language. */
export const dish = (x: { name: string; nameBn: string | null }, l: Locale) =>
  l === "bn" && x.nameBn ? x.nameBn : x.name;

/** Where an order is: "T3", "Room 108" or "Takeaway". */
export const placeOf = (
  o: { type: OrderType; table: { name: string } | null; room: { number: string } | null },
  t: T,
  l: Locale,
) => o.table?.name ?? (o.room ? t("restaurant.roomN", { n: o.room.number }) : typeLabel(o.type, l));

/** A failed write as a sentence in the reader's language. */
export const rbError = (t: T, res: Extract<ApiResult<unknown>, { ok: false }>) => {
  const key = `restaurant.errors.${res.code}` as MessageKey;
  const translated = t(key);
  return translated === key ? res.message : translated;
};

/**
 * Keeps a screen live: listens to the property's restaurant feed and refreshes
 * the server data (debounced). `onEvent` sees each event's topic and payload.
 */
export function useRestaurantLive(
  propertyId: string,
  onEvent?: (payload: { topic?: string; payload?: Record<string, unknown> }) => void,
) {
  const router = useRouter();
  const [connected, setConnected] = React.useState(false);
  const handler = React.useRef(onEvent);
  handler.current = onEvent;
  React.useEffect(() => {
    if (typeof EventSource === "undefined") return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const source = new EventSource(`/api/v1/properties/${propertyId}/restaurant/events`, {
      withCredentials: true,
    });
    source.addEventListener("ready", () => setConnected(true));
    source.addEventListener("restaurant", (e) => {
      try {
        handler.current?.(JSON.parse((e as MessageEvent<string>).data));
      } catch {
        /* ignore a malformed event */
      }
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
      {connected ? t("restaurant.live") : t("restaurant.offline")}
    </span>
  );
}

/** Manager approval: pick a manager and type their PIN. */
export function ApprovalFields({ approvers, t }: { approvers: Approver[]; t: T }) {
  const usable = approvers.filter((a) => a.hasPin);
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-warning/40 bg-warning/5 p-3">
      <p className="text-sm font-medium">{t("restaurant.approval.title")}</p>
      {usable.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("restaurant.approval.none")}</p>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("restaurant.approval.manager")}>
            <NativeSelect name="approver" defaultValue={usable[0]?.userId}>
              {usable.map((a) => (
                <option key={a.userId} value={a.userId}>
                  {a.name}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label={t("restaurant.approval.pin")}>
            <Input
              name="pin"
              type="password"
              inputMode="numeric"
              autoComplete="off"
              pattern="\d{4,6}"
              required
            />
          </Field>
        </div>
      )}
    </div>
  );
}

export const approvalOf = (form: FormData) => {
  const approverUserId = String(form.get("approver") ?? "");
  const pin = String(form.get("pin") ?? "");
  return approverUserId && pin ? { approverUserId, pin } : null;
};

export function useL(): Locale {
  return useLocale();
}
