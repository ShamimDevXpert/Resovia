"use client";
import { PLAN_LABELS } from "@resovia/core";
import { StatusChip } from "@resovia/ui";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@resovia/ui/primitives/dialog";
import * as React from "react";
import { useLocale, useT } from "@/i18n/client";
import { apiGet } from "../rooms-rates/client-api";
import { day, taka } from "./format";
import { PayButtons } from "./pay-buttons";
import type { InvoiceJson } from "./types";

type Payment = {
  id: string;
  tranId: string;
  gateway: string;
  method: string;
  status: "initiated" | "succeeded" | "failed" | "cancelled";
  amountPaisa: number;
  cardType: string | null;
  createdAt: string;
};

export const INVOICE_TONE = { open: "warning", paid: "success", void: "neutral" } as const;

export function InvoiceDialog({
  invoice,
  onOpenChange,
  canPay,
}: {
  invoice: InvoiceJson | null;
  onOpenChange: (open: boolean) => void;
  canPay: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const [payments, setPayments] = React.useState<Payment[]>([]);
  React.useEffect(() => {
    setPayments([]);
    if (!invoice) return;
    apiGet<{ payments: Payment[] }>(`/billing/invoices/${invoice.id}`)
      .then((r) => setPayments(r.payments))
      .catch(() => undefined);
  }, [invoice]);
  if (!invoice) return null;
  const lineLabel = (code: string, fallback: string) => {
    const key = `billing.invoices.lines.${code}` as "billing.invoices.lines.subscription";
    const label = t(key);
    return label === key ? fallback : label;
  };
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {invoice.number}
            <StatusChip tone={INVOICE_TONE[invoice.status]}>
              {t(`billing.invoices.statuses.${invoice.status}`)}
            </StatusChip>
          </DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-3 text-sm">
          <p className="text-muted-foreground">
            {PLAN_LABELS[invoice.planCode][locale]} · {t(`billing.invoices.kinds.${invoice.kind}`)}
            {invoice.periodStart && invoice.periodEnd
              ? ` · ${day(invoice.periodStart, locale)} – ${day(invoice.periodEnd, locale)}`
              : ""}
          </p>
          <div className="divide-y rounded-lg border">
            {invoice.lines.map((l, i) => (
              <div key={i} className="flex justify-between gap-3 px-3 py-2">
                <div>
                  <p>{lineLabel(l.code, l.label)}</p>
                  {lineLabel(l.code, l.label) !== l.label && (
                    <p className="text-xs text-muted-foreground">{l.label}</p>
                  )}
                </div>
                <p className="tabular">
                  {l.amountPaisa < 0
                    ? `−${taka(-l.amountPaisa, locale)}`
                    : taka(l.amountPaisa, locale)}
                </p>
              </div>
            ))}
            {invoice.vatPaisa > 0 && (
              <div className="flex justify-between px-3 py-2">
                <p>{t("billing.invoices.vat")}</p>
                <p className="tabular">{taka(invoice.vatPaisa, locale)}</p>
              </div>
            )}
            <div className="flex justify-between px-3 py-2 font-semibold">
              <p>{t("billing.invoices.total")}</p>
              <p className="tabular">{taka(invoice.totalPaisa, locale)}</p>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            {invoice.status === "paid" && invoice.paidAt
              ? t("billing.invoices.paidOn", { date: day(invoice.paidAt, locale) })
              : invoice.status === "void"
                ? invoice.voidReason
                : t("billing.due", { date: day(invoice.dueAt, locale) })}
          </p>
          {payments.length > 0 && (
            <div className="flex flex-col gap-1">
              <p className="font-medium">{t("billing.invoices.payments")}</p>
              {payments.map((p) => (
                <p key={p.id} className="flex justify-between text-xs text-muted-foreground">
                  <span>
                    {day(p.createdAt, locale)} · {p.method} · {p.cardType ?? p.gateway}
                  </span>
                  <span>{t(`billing.invoices.paymentStatus.${p.status}`)}</span>
                </p>
              ))}
            </div>
          )}
          {invoice.status === "open" && canPay && <PayButtons invoiceId={invoice.id} />}
        </div>
      </DialogContent>
    </Dialog>
  );
}
