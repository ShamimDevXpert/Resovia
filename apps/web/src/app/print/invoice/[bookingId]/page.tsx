import { formatTaka } from "@resovia/ui";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { bookingsContext } from "@/components/bookings/server";
import { PrintButton } from "@/components/front-desk/print-button";
import { pct, type Invoice } from "@/components/front-desk/types";
import { apiFetch } from "@/lib/api-server";

export const metadata: Metadata = { title: "Invoice" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Printable tax invoice: frozen at check-out, a live pro-forma before that. */
export default async function InvoicePage({ params }: { params: Promise<{ bookingId: string }> }) {
  const { bookingId } = await params;
  if (!UUID.test(bookingId)) notFound();
  const { property, t, locale } = await bookingsContext();
  const { status, data } = await apiFetch<Invoice>(
    `/properties/${property.id}/bookings/${bookingId}/invoice`,
  );
  if (status !== 200) notFound();
  const v = data.view;
  const tk = (p: number) => formatTaka(p, { bangla: locale === "bn", decimals: "always" });
  const date = (iso: string) =>
    new Intl.DateTimeFormat(locale === "bn" ? "bn-BD" : "en-GB", {
      dateStyle: "medium",
      timeZone: property.timezone,
    }).format(new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso));

  return (
    <article className="space-y-8 text-sm" data-testid="invoice">
      <header className="flex items-start justify-between gap-6">
        <div>
          <div className="text-xl font-semibold">{v.property.name}</div>
          <div className="text-muted-foreground">
            {[v.property.address, v.property.city].filter(Boolean).join(", ")}
          </div>
          <div className="text-muted-foreground">
            {[v.property.phone, v.property.email].filter(Boolean).join(" · ")}
          </div>
          {v.property.vatRegistrationNo && (
            <div className="text-muted-foreground">
              {t("frontDesk.invoice.vatReg", { n: v.property.vatRegistrationNo })}
            </div>
          )}
        </div>
        <div className="text-right">
          <div className="text-lg font-semibold" data-testid="invoice-title">
            {data.issued ? t("frontDesk.invoice.title") : t("frontDesk.invoice.proForma")}
          </div>
          {data.issued ? (
            <>
              <div className="font-mono" data-testid="invoice-number">
                {data.number}
              </div>
              <div className="text-muted-foreground">
                {t("frontDesk.invoice.issued", { date: date(data.issuedAt) })}
              </div>
            </>
          ) : (
            <div className="text-muted-foreground">{t("frontDesk.invoice.notIssued")}</div>
          )}
          <div className="mt-3">
            <PrintButton label={t("frontDesk.invoice.print")} />
          </div>
        </div>
      </header>

      <section className="grid grid-cols-3 gap-6 rounded-lg border p-4">
        <div>
          <div className="text-muted-foreground">
            {v.company ? t("frontDesk.invoice.billedTo") : t("frontDesk.invoice.guest")}
          </div>
          <div className="font-medium">{v.company?.name ?? v.guest.fullName}</div>
          {v.company?.address && <div>{v.company.address}</div>}
          {v.company?.taxId && <div>BIN {v.company.taxId}</div>}
          {v.company && <div className="text-muted-foreground">{v.guest.fullName}</div>}
        </div>
        <div>
          <div className="text-muted-foreground">{t("frontDesk.invoice.stay")}</div>
          <div className="font-medium">
            {date(v.booking.checkIn)} – {date(v.booking.checkOut)}
          </div>
        </div>
        <div>
          <div className="text-muted-foreground">{t("frontDesk.invoice.booking")}</div>
          <div className="font-mono font-medium">{v.booking.code}</div>
        </div>
      </section>

      <table className="w-full">
        <thead className="border-b text-left text-muted-foreground">
          <tr>
            <th className="py-2 font-medium">{t("frontDesk.folio.date")}</th>
            <th className="py-2 font-medium">{t("frontDesk.folio.item")}</th>
            <th className="py-2 text-right font-medium">{t("frontDesk.folio.amount")}</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {v.lines.map((line, i) => (
            <tr key={i}>
              <td className="py-2 pr-4 whitespace-nowrap">
                {line.serviceDate ? date(line.serviceDate) : ""}
              </td>
              <td className="py-2">
                {t(`frontDesk.folio.kind.${line.kind}`)}
                <span className="text-muted-foreground"> · {line.description}</span>
              </td>
              <td className="py-2 text-right tabular-nums">{tk(line.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="ml-auto w-full max-w-sm space-y-1.5" data-testid="invoice-totals">
        <Row label={t("frontDesk.folio.subtotal")} value={tk(v.totals.subtotal)} />
        <Row
          label={t("frontDesk.folio.serviceCharge", { rate: pct(v.rates.serviceChargeBps) })}
          value={tk(v.totals.serviceCharge)}
          testId="invoice-sc"
        />
        <Row
          label={t("frontDesk.folio.vat", { rate: pct(v.rates.vatBps) })}
          value={tk(v.totals.vat)}
          testId="invoice-vat"
        />
        {v.totals.rounding !== 0 && (
          <Row label={t("frontDesk.folio.rounding")} value={tk(v.totals.rounding)} />
        )}
        <Row
          strong
          label={t("frontDesk.folio.total")}
          value={tk(v.totals.total)}
          testId="invoice-total"
        />
        <Row label={t("frontDesk.folio.paid")} value={tk(v.totals.paid)} />
        <Row
          strong
          label={t("frontDesk.folio.balance")}
          value={tk(v.totals.balance)}
          testId="invoice-balance"
        />
      </div>

      {v.payments.length > 0 && (
        <section>
          <div className="mb-2 font-medium">{t("frontDesk.invoice.payments")}</div>
          <table className="w-full">
            <tbody className="divide-y">
              {v.payments.map((p, i) => (
                <tr key={i}>
                  <td className="py-1.5">{date(p.receivedAt)}</td>
                  <td className="py-1.5">{t(`bookings.method.${p.method}`)}</td>
                  <td className="py-1.5 font-mono text-muted-foreground">{p.receiptNo ?? ""}</td>
                  <td className="py-1.5 text-right tabular-nums">{tk(p.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <footer className="border-t pt-4 text-center text-muted-foreground">
        {t("frontDesk.invoice.thanks")}
      </footer>
    </article>
  );
}

function Row({
  label,
  value,
  strong,
  testId,
}: {
  label: string;
  value: string;
  strong?: boolean;
  testId?: string;
}) {
  return (
    <div className={`flex justify-between gap-4 ${strong ? "border-t pt-1.5 font-semibold" : ""}`}>
      <span className={strong ? "" : "text-muted-foreground"}>{label}</span>
      <span className="tabular-nums" data-testid={testId}>
        {value}
      </span>
    </div>
  );
}
