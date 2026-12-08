"use client";
import {
  Banner,
  Button,
  EmptyState,
  Input,
  Label,
  NativeSelect,
  StatStrip,
  StatusChip,
  cn,
} from "@resovia/ui";
import { ArrowDownLeft, ArrowUpRight, CreditCard, Hash, Wallet } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useLocale, useT } from "@/i18n/client";
import { api } from "../bookings/api";
import { formatDate, formatDateTime, money } from "../bookings/format";
import type { DueList, PaymentList } from "./types";

const METHODS = ["cash", "card", "bkash", "nagad", "rocket", "bank", "other"] as const;

type Props = {
  tab: "all" | "due" | "refunds";
  propertyId: string;
  timeZone: string;
  list: PaymentList | null;
  due: DueList | null;
  filters: { from: string; to: string; method: string; q: string; page: number };
  cashboxOpen: boolean;
  canOpenCashbox: boolean;
};

/** Payments: every payment and refund with filters, what is still owed, and receipts. */
export function PaymentsScreen(props: Props) {
  const { tab, list, due, filters } = props;
  const t = useT();
  const locale = useLocale();

  return (
    <div className="space-y-6" data-testid="payments-screen">
      <CashboxBar {...props} />
      {list && (
        <StatStrip
          items={[
            {
              icon: <ArrowDownLeft />,
              label: t("payments.stats.received"),
              value: money(list.received, locale),
            },
            {
              icon: <ArrowUpRight />,
              label: t("payments.stats.refunded"),
              value: money(list.refunded, locale),
            },
            {
              icon: <Wallet />,
              label: t("payments.stats.net"),
              value: money(list.received - list.refunded, locale),
            },
            { icon: <Hash />, label: t("payments.stats.count"), value: list.total },
          ]}
        />
      )}

      {tab !== "due" && (
        <form
          method="get"
          className="grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-[1fr_1fr_1fr_2fr_auto] sm:items-end"
        >
          <div className="space-y-1">
            <Label htmlFor="f-from">{t("payments.filters.from")}</Label>
            <Input id="f-from" type="date" name="from" defaultValue={filters.from} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="f-to">{t("payments.filters.to")}</Label>
            <Input id="f-to" type="date" name="to" defaultValue={filters.to} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="f-method">{t("payments.filters.method")}</Label>
            <NativeSelect
              id="f-method"
              name="method"
              defaultValue={filters.method}
              data-testid="filter-method"
            >
              <option value="">{t("payments.filters.all")}</option>
              {METHODS.map((m) => (
                <option key={m} value={m}>
                  {t(`bookings.method.${m}`)}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="space-y-1">
            <Label htmlFor="f-q">{t("payments.filters.search")}</Label>
            <Input id="f-q" name="q" defaultValue={filters.q} data-testid="filter-q" />
          </div>
          <Button type="submit" variant="outline" data-testid="filter-apply">
            {t("payments.filters.apply")}
          </Button>
        </form>
      )}

      {list && <PaymentsTable {...props} list={list} />}
      {due && <DueTable due={due} />}
    </div>
  );
}

function CashboxBar({ propertyId, cashboxOpen, canOpenCashbox }: Props) {
  const t = useT();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const open = async () => {
    setBusy(true);
    const r = await api(`/properties/${propertyId}/payments/cashbox/open`, {
      method: "POST",
      body: { floatPaisa: 0 },
    });
    setBusy(false);
    if (r.ok) router.refresh();
  };
  return (
    <Banner
      tone={cashboxOpen ? "success" : "highlight"}
      icon={<Wallet />}
      action={
        !cashboxOpen && canOpenCashbox ? (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void open()}
            data-testid="open-cashbox"
          >
            {t("payments.cashbox.openIt")}
          </Button>
        ) : (
          <Button asChild size="sm" variant="ghost">
            <Link href="/cashbox">{t("payments.cashbox.closeIt")}</Link>
          </Button>
        )
      }
    >
      <span data-testid="cashbox-state">
        {cashboxOpen
          ? t("payments.cashbox.open")
          : `${t("payments.cashbox.closed")} · ${t("frontDesk.pay.cashClosed")}`}
      </span>
    </Banner>
  );
}

function PaymentsTable({ list, tab, filters, timeZone }: Props & { list: PaymentList }) {
  const t = useT();
  const locale = useLocale();
  if (list.rows.length === 0) {
    return (
      <EmptyState
        icon={<CreditCard className="size-5" aria-hidden />}
        title={tab === "refunds" ? t("payments.emptyRefunds") : t("payments.empty")}
      />
    );
  }
  const pageHref = (page: number) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(filters)) if (v && k !== "page") q.set(k, String(v));
    q.set("page", String(page));
    return `?${q}`;
  };
  return (
    <div className="space-y-3">
      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm" data-testid="payments-table">
          <thead className="bg-muted/50 text-left text-muted-foreground">
            <tr>
              <th className="px-4 py-2.5 font-medium">{t("payments.col.date")}</th>
              <th className="px-4 py-2.5 font-medium">{t("payments.col.receipt")}</th>
              <th className="px-4 py-2.5 font-medium">{t("payments.col.booking")}</th>
              <th className="px-4 py-2.5 font-medium">{t("payments.col.guest")}</th>
              <th className="px-4 py-2.5 font-medium">{t("payments.col.method")}</th>
              <th className="px-4 py-2.5 font-medium">{t("payments.col.reference")}</th>
              <th className="px-4 py-2.5 font-medium">{t("payments.col.by")}</th>
              <th className="px-4 py-2.5 text-right font-medium">{t("payments.col.amount")}</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {list.rows.map((row) => (
              <tr key={row.id} data-testid="payment-row">
                <td className="px-4 py-2.5 whitespace-nowrap">
                  {formatDateTime(row.receivedAt, locale, timeZone)}
                </td>
                <td className="px-4 py-2.5">
                  <Link
                    href={`/print/receipt/${row.id}`}
                    target="_blank"
                    className="font-mono text-primary hover:underline"
                  >
                    {row.receiptNo ?? "—"}
                  </Link>
                </td>
                <td className="px-4 py-2.5">
                  {row.bookingId ? (
                    <Link href={`/bookings/${row.bookingId}`} className="font-mono hover:underline">
                      {row.bookingCode}
                    </Link>
                  ) : (
                    "—"
                  )}
                </td>
                <td className="px-4 py-2.5">{row.guestName ?? "—"}</td>
                <td className="px-4 py-2.5">
                  <StatusChip tone={row.amount < 0 ? "warning" : "neutral"}>
                    {t(`bookings.method.${row.method}`)}
                  </StatusChip>
                </td>
                <td className="px-4 py-2.5 text-muted-foreground">
                  {row.reason ?? row.reference ?? ""}
                  {row.isDeposit && row.amount > 0 ? ` · ${t("bookings.detail.deposit")}` : ""}
                </td>
                <td className="px-4 py-2.5 text-muted-foreground">{row.receivedBy ?? "—"}</td>
                <td
                  className={cn(
                    "px-4 py-2.5 text-right font-medium tabular-nums",
                    row.amount < 0 && "text-danger",
                  )}
                >
                  {money(row.amount, locale)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex justify-end gap-2">
        {filters.page > 0 && (
          <Button asChild variant="outline" size="sm">
            <Link href={pageHref(filters.page - 1)}>{t("payments.prev")}</Link>
          </Button>
        )}
        {(filters.page + 1) * 50 < list.total && (
          <Button asChild variant="outline" size="sm">
            <Link href={pageHref(filters.page + 1)}>{t("payments.next")}</Link>
          </Button>
        )}
      </div>
    </div>
  );
}

function DueTable({ due }: { due: DueList }) {
  const t = useT();
  const locale = useLocale();
  if (due.rows.length === 0) {
    return (
      <EmptyState icon={<Wallet className="size-5" aria-hidden />} title={t("payments.emptyDue")} />
    );
  }
  return (
    <div className="overflow-x-auto rounded-xl border bg-card">
      <table className="w-full text-sm" data-testid="due-table">
        <thead className="bg-muted/50 text-left text-muted-foreground">
          <tr>
            <th className="px-4 py-2.5 font-medium">{t("payments.col.booking")}</th>
            <th className="px-4 py-2.5 font-medium">{t("payments.col.guest")}</th>
            <th className="px-4 py-2.5 font-medium">{t("payments.due.status")}</th>
            <th className="px-4 py-2.5 font-medium">{t("payments.due.departure")}</th>
            <th className="px-4 py-2.5 font-medium">{t("payments.due.billTo")}</th>
            <th className="px-4 py-2.5 text-right font-medium">{t("payments.due.total")}</th>
            <th className="px-4 py-2.5 text-right font-medium">{t("payments.due.balance")}</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {due.rows.map((row) => (
            <tr key={row.id} data-testid="due-row">
              <td className="px-4 py-2.5">
                <Link
                  href={`/bookings/${row.id}`}
                  className="font-mono text-primary hover:underline"
                >
                  {row.code}
                </Link>
              </td>
              <td className="px-4 py-2.5">{row.guestName}</td>
              <td className="px-4 py-2.5">
                <StatusChip tone={row.status === "checked_in" ? "info" : "warning"}>
                  {t(`bookings.status.${row.status}`)}
                </StatusChip>
              </td>
              <td className="px-4 py-2.5">{formatDate(row.checkOut, locale)}</td>
              <td className="px-4 py-2.5 text-muted-foreground">{row.billTo ?? "—"}</td>
              <td className="px-4 py-2.5 text-right tabular-nums">{money(row.total, locale)}</td>
              <td className="px-4 py-2.5 text-right font-semibold tabular-nums text-danger">
                {money(row.balance, locale)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
