"use client";
import { initialsOf, type DayState, type Remark } from "@resovia/core/staff";
import { cn, StatusChip, type StatusTone } from "@resovia/ui";
import { CalendarIcon, CheckIcon, MinusIcon, XIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import type { MessageKey } from "@/i18n";
import { useT } from "@/i18n/client";
import { useToast } from "../bookings/toast";
import { apiSend, type ApiResult } from "../rooms-rates/client-api";

type T = ReturnType<typeof useT>;

export const STATE_TONE: Record<DayState, StatusTone> = {
  present: "success",
  half_day: "warning",
  absent: "danger",
  leave: "info",
  off: "neutral",
  not_marked: "neutral",
};

const STATE_ICON: Partial<Record<DayState, React.ReactNode>> = {
  present: <CheckIcon />,
  absent: <XIcon />,
  leave: <CalendarIcon />,
  not_marked: <MinusIcon />,
};

export function StateChip({ state, approvedLeave }: { state: DayState; approvedLeave?: boolean }) {
  const t = useT();
  return (
    <StatusChip tone={STATE_TONE[state]} icon={STATE_ICON[state]}>
      {state === "leave" && approvedLeave
        ? t("staff.state.approvedLeave")
        : t(`staff.state.${state}` as MessageKey)}
    </StatusChip>
  );
}

const REMARK_TONE: Record<Remark["kind"], StatusTone> = {
  late: "warning",
  checkout_pending: "neutral",
  approved_leave: "neutral",
  day_off: "neutral",
  half_day: "warning",
  corrected: "info",
  correction_pending: "accent",
  self_check_in: "info",
  outside_fence: "danger",
};

export function RemarkChips({ remarks }: { remarks: Remark[] }) {
  const t = useT();
  if (remarks.length === 0) return <span className="text-muted-foreground">—</span>;
  return (
    <div className="flex flex-wrap gap-1">
      {remarks.map((r) => (
        <StatusChip key={r.kind} tone={REMARK_TONE[r.kind]} className="rounded-md">
          {r.kind === "late"
            ? t("staff.remark.late", { minutes: r.minutes })
            : t(`staff.remark.${r.kind}` as MessageKey)}
        </StatusChip>
      ))}
    </div>
  );
}

const AVATAR_TONES = [
  "bg-primary/12 text-primary",
  "bg-accent/25 text-accent-foreground dark:text-accent",
  "bg-info/12 text-info",
  "bg-success/12 text-success",
  "bg-warning/15 text-warning",
];

export function PersonCell({
  name,
  code,
  sub,
  className,
}: {
  name: string;
  code: string;
  sub?: React.ReactNode;
  className?: string;
}) {
  const tone =
    AVATAR_TONES[[...code].reduce((s, c) => s + c.charCodeAt(0), 0) % AVATAR_TONES.length];
  return (
    <div className={cn("flex min-w-0 items-center gap-3", className)}>
      <span
        aria-hidden
        className={cn(
          "grid size-9 shrink-0 place-items-center rounded-full text-xs font-semibold",
          tone,
        )}
      >
        {initialsOf(name)}
      </span>
      <div className="min-w-0">
        <div className="truncate font-medium">{name}</div>
        <div className="truncate text-xs text-muted-foreground">
          {code}
          {sub ? <> · {sub}</> : null}
        </div>
      </div>
    </div>
  );
}

/** A failed write as a sentence in the reader's language. */
export const staffError = (t: T, res: Extract<ApiResult<unknown>, { ok: false }>) => {
  const key = `staff.errors.${res.code}` as MessageKey;
  const translated = t(key);
  return translated === key ? res.message : translated;
};

/**
 * Send a write to /properties/:id/staff…, toast the error, refresh the page on
 * success. Returns the result so callers can react to it.
 */
export function useStaffSend(propertyId: string) {
  const t = useT();
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = React.useTransition();
  const send = React.useCallback(
    <R,>(
      method: "POST" | "PATCH" | "PUT",
      path: string,
      body: unknown,
      opts: { success?: string | ((data: R) => string | null); quiet?: boolean } = {},
    ) =>
      new Promise<ApiResult<R>>((resolve) => {
        start(async () => {
          const res = await apiSend<R>(method, `/properties/${propertyId}/staff${path}`, body);
          if (!res.ok) {
            if (!opts.quiet) toast({ tone: "danger", text: staffError(t, res) });
          } else {
            const msg = typeof opts.success === "function" ? opts.success(res.data) : opts.success;
            if (msg) toast({ tone: "success", text: msg });
            router.refresh();
          }
          resolve(res);
        });
      }),
    [propertyId, router, t, toast],
  );
  return { send, pending };
}

export const TextArea = (props: React.ComponentProps<"textarea">) => (
  <textarea
    {...props}
    className={cn(
      "min-h-20 w-full rounded-lg border bg-background px-3 py-2 text-sm shadow-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
      props.className,
    )}
  />
);

/** Month label: "November 2026". */
export const monthLabel = (month: string, locale: "en" | "bn") =>
  new Intl.DateTimeFormat(locale === "bn" ? "bn-BD" : "en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${month}-01T00:00:00Z`));

export const shiftMonth = (month: string, by: number) => {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y!, m! - 1 + by, 1));
  return d.toISOString().slice(0, 7);
};
