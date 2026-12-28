"use client";
import { cn, StatusChip, type StatusTone } from "@resovia/ui";
import { useRouter } from "next/navigation";
import * as React from "react";
import type { MessageKey } from "@/i18n";
import { useLocale, useT } from "@/i18n/client";
import { useToast } from "../bookings/toast";
import { apiSend, type ApiResult } from "../rooms-rates/client-api";
import { FilterPills } from "./filter-pills";
import { fmtDate, fmtDateTime, fmtTime } from "./format";

export { FilterPills, fmtDate, fmtDateTime, fmtTime };

type T = ReturnType<typeof useT>;

/** A failed write in the reader's language when we have the code, else the server's sentence. */
export const commsError = (t: T, res: Extract<ApiResult<unknown>, { ok: false }>) => {
  for (const key of [`comms.errors.${res.code}`, `ai.errors.${res.code}`] as MessageKey[]) {
    const translated = t(key);
    if (translated !== key) return translated;
  }
  return res.message;
};

/** Send a write under /properties/:id, toast errors, refresh the page on success. */
export function useSend(propertyId: string) {
  const t = useT();
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = React.useTransition();
  const send = React.useCallback(
    <R,>(
      method: "POST" | "PATCH" | "PUT",
      path: string,
      body?: unknown,
      opts: { success?: string; refresh?: boolean; quiet?: boolean } = {},
    ) =>
      new Promise<ApiResult<R>>((resolve) => {
        start(async () => {
          const res = await apiSend<R>(method, `/properties/${propertyId}${path}`, body);
          if (!res.ok) {
            if (!opts.quiet) toast({ tone: "danger", text: commsError(t, res) });
          } else {
            if (opts.success) toast({ tone: "success", text: opts.success });
            if (opts.refresh !== false) router.refresh();
          }
          resolve(res);
        });
      }),
    [propertyId, router, t, toast],
  );
  return { send, pending };
}

export const TextArea = React.forwardRef<HTMLTextAreaElement, React.ComponentProps<"textarea">>(
  function TextArea(props, ref) {
    return (
      <textarea
        ref={ref}
        {...props}
        className={cn(
          "min-h-20 w-full rounded-lg border border-input bg-card px-3 py-2 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40",
          props.className,
        )}
      />
    );
  },
);

export function useFormat() {
  const locale = useLocale();
  return {
    locale,
    date: (d: string) => fmtDate(d, locale),
    dateTime: (d: string) => fmtDateTime(d, locale),
    time: (d: string) => fmtTime(d, locale),
  };
}

const DELIVERY_TONE: Record<string, StatusTone> = {
  queued: "info",
  sent: "success",
  failed: "danger",
  skipped: "neutral",
};

export function DeliveryChip({ status }: { status: string }) {
  const t = useT();
  return (
    <StatusChip tone={DELIVERY_TONE[status] ?? "neutral"}>
      {t(`comms.status.${status}` as MessageKey)}
    </StatusChip>
  );
}

export function Stars({ rating, className }: { rating: number; className?: string }) {
  return (
    <span className={cn("inline-flex text-rating", className)} aria-label={`${rating} / 5`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <span key={n} aria-hidden className={n <= rating ? "" : "opacity-25"}>
          ★
        </span>
      ))}
    </span>
  );
}
