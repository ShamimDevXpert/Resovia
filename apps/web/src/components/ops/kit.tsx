"use client";
import { parseQty } from "@resovia/core/inventory";
import { formatTaka, takaToPaisa } from "@resovia/core/money";
import { Button, Input } from "@resovia/ui";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import * as React from "react";
import { useToast } from "@/components/bookings/toast";
import { apiSend } from "@/components/rooms-rates/client-api";
import { Field, FormDialog } from "@/components/rooms-rates/form";
import { useLocale, useT } from "@/i18n/client";

export type Locale = "en" | "bn";
export type Label = { en: string; bn: string };

/** A bilingual label from core, in the reader's language. */
export const lbl = (label: Label, locale: Locale) => label[locale];

/** A name the property typed, with its optional Bangla version. */
export const named = (x: { name: string; nameBn?: string | null }, locale: Locale) =>
  locale === "bn" && x.nameBn ? x.nameBn : x.name;

export const useTaka = () => {
  const locale = useLocale();
  return React.useCallback(
    (paisa: number) => formatTaka(paisa, { bangla: locale === "bn" }),
    [locale],
  );
};

/**
 * Sends a write, shows a toast and refreshes the server data.
 * Returns the error message (for a form's error line) or null.
 */
export function useWrite() {
  const toast = useToast();
  const router = useRouter();
  return React.useCallback(
    async <T,>(
      method: "POST" | "PATCH" | "PUT" | "DELETE",
      path: string,
      body: unknown,
      success?: string,
    ): Promise<{ error: string | null; data?: T }> => {
      const res = await apiSend<T>(method, path, body);
      if (!res.ok) return { error: res.message };
      if (success) toast({ tone: "success", text: success });
      router.refresh();
      return { error: null, data: res.data };
    },
    [toast, router],
  );
}

/** Replaces search params on the current page (filters), dropping empty values and the page number. */
export function useFilters() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  return React.useCallback(
    (patch: Record<string, string | null | undefined>) => {
      const next = new URLSearchParams(params.toString());
      next.delete("page");
      for (const [k, v] of Object.entries(patch)) {
        if (v) next.set(k, v);
        else next.delete(k);
      }
      const qs = next.toString();
      router.push(qs ? `${pathname}?${qs}` : pathname);
    },
    [router, pathname, params],
  );
}

export function Pager({
  page,
  pageSize,
  total,
}: {
  page: number;
  pageSize: number;
  total: number;
}) {
  const t = useT();
  const pathname = usePathname();
  const params = useSearchParams();
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  const href = (n: number) => {
    const next = new URLSearchParams(params.toString());
    next.set("page", String(n));
    return `${pathname}?${next.toString()}`;
  };
  return (
    <div className="flex items-center justify-end gap-2 text-sm text-muted-foreground">
      <span>{t("ops.pageOf", { page, pages })}</span>
      <Button asChild variant="outline" size="icon-sm" disabled={page <= 1}>
        <Link href={href(Math.max(1, page - 1))} aria-label={t("ops.previous")}>
          <ChevronLeftIcon />
        </Link>
      </Button>
      <Button asChild variant="outline" size="icon-sm" disabled={page >= pages}>
        <Link href={href(Math.min(pages, page + 1))} aria-label={t("ops.next")}>
          <ChevronRightIcon />
        </Link>
      </Button>
    </div>
  );
}

/** Money cell: right-aligned tabular figures. */
export function Money({ paisa, className }: { paisa: number; className?: string }) {
  const taka = useTaka();
  return <span className={`tabular ${className ?? ""}`}>{taka(paisa)}</span>;
}

/** Asks for a reason (void, reverse, cancel) and sends it. */
export function ReasonDialog({
  open,
  onOpenChange,
  title,
  description,
  submitLabel,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  submitLabel: React.ReactNode;
  onSubmit: (reason: string) => Promise<string | null>;
}) {
  const t = useT();
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      submitLabel={submitLabel}
      onSubmit={(form) => onSubmit(String(form.get("reason") ?? "").trim())}
    >
      <Field label={t("ops.reason")}>
        <Input name="reason" required minLength={3} maxLength={300} autoFocus />
      </Field>
    </FormDialog>
  );
}

/** A typed quantity in thousandths ("1.5" → 1500), or NaN when it is not a number. */
export const readQty = (input: string): number => {
  try {
    return parseQty(input);
  } catch {
    return Number.NaN;
  }
};

/** A typed Taka amount in paisa ("1,250.50" → 125050), or NaN when it is not a number. */
export const readTaka = (input: string): number => {
  try {
    return takaToPaisa(input);
  } catch {
    return Number.NaN;
  }
};
