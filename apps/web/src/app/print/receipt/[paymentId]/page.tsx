import { formatTaka } from "@resovia/ui";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { bookingsContext } from "@/components/bookings/server";
import { PrintButton } from "@/components/front-desk/print-button";
import type { Receipt } from "@/components/front-desk/types";
import { apiFetch } from "@/lib/api-server";

export const metadata: Metadata = { title: "Receipt" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Printable receipt for one payment or refund. */
export default async function ReceiptPage({ params }: { params: Promise<{ paymentId: string }> }) {
  const { paymentId } = await params;
  if (!UUID.test(paymentId)) notFound();
  const { property, t, locale } = await bookingsContext();
  const { status, data: r } = await apiFetch<Receipt>(
    `/properties/${property.id}/payments/${paymentId}/receipt`,
  );
  if (status !== 200) notFound();
  const tk = (p: number) => formatTaka(p, { bangla: locale === "bn", decimals: "always" });
  const when = new Intl.DateTimeFormat(locale === "bn" ? "bn-BD" : "en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: property.timezone,
  }).format(new Date(r.receivedAt));

  return (
    <article className="mx-auto max-w-md space-y-6 text-sm" data-testid="receipt">
      <header className="text-center">
        <div className="text-lg font-semibold">{r.property.name}</div>
        <div className="text-muted-foreground">
          {[r.property.address, r.property.city].filter(Boolean).join(", ")}
        </div>
        <div className="mt-3 text-base font-semibold">
          {r.refund ? t("frontDesk.receipt.refundTitle") : t("frontDesk.receipt.title")}
        </div>
        <div className="font-mono" data-testid="receipt-number">
          {r.receiptNo}
        </div>
        <div className="text-muted-foreground">{when}</div>
      </header>
      <div className="rounded-lg border p-4 text-center">
        <div className="text-3xl font-semibold tabular-nums" data-testid="receipt-amount">
          {tk(Math.abs(r.amount))}
        </div>
        <div className="text-muted-foreground">{t(`bookings.method.${r.method}`)}</div>
        {r.reference && <div className="font-mono text-muted-foreground">{r.reference}</div>}
        {r.reason && <div className="mt-1">{r.reason}</div>}
      </div>
      <dl className="space-y-1.5">
        <Row label={t("frontDesk.receipt.from")} value={r.guest.fullName ?? "—"} />
        <Row label={t("frontDesk.receipt.forBooking")} value={r.bookingCode ?? "—"} />
        <Row label={t("frontDesk.receipt.by")} value={r.receivedBy ?? "—"} />
        {r.balanceAfter !== null && (
          <Row label={t("frontDesk.receipt.balanceAfter")} value={tk(r.balanceAfter)} />
        )}
      </dl>
      <div className="text-center">
        <PrintButton label={t("frontDesk.invoice.print")} />
      </div>
    </article>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-medium">{value}</dd>
    </div>
  );
}
