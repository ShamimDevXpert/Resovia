import { Banner, formatTaka } from "@resovia/ui";
import { MessageCircleIcon, PhoneIcon, StarIcon } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { fmtDate, fmtDateTime } from "@/components/comms/shared";
import { StaysChrome } from "@/components/stays/chrome";
import { PayAgain } from "@/components/stays/pay-again";
import { TripStateChip } from "@/components/stays/trip-bits";
import type { TripDetail } from "@/components/stays/types";
import { getT } from "@/i18n/server";
import { apiFetch } from "@/lib/api-server";

type Props = {
  params: Promise<{ bookingId: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
};

export const metadata = { title: "Booking", robots: { index: false } };

const RESULTS = ["succeeded", "failed", "cancelled"] as const;

/** One booking: status, payment, hotel contact, chat and review. */
export default async function TripPage({ params, searchParams }: Props) {
  const { bookingId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(bookingId)) notFound();
  const { status, data: b } = await apiFetch<TripDetail>(`/guest/bookings/${bookingId}`);
  if (status === 401) redirect(`/stays/sign-in?next=/stays/trips/${bookingId}`);
  if (status !== 200) notFound();
  const sp = await searchParams;
  const result = RESULTS.find((r) => r === sp.payment);
  const { t, locale } = await getT();
  const taka = (p: number) => formatTaka(p, { bangla: locale === "bn" });

  return (
    <StaysChrome t={t} signedIn>
      <div className="mx-auto grid max-w-3xl gap-4 px-4 py-8" data-testid="trip">
        {result ? (
          <Banner tone={result === "succeeded" ? "success" : "highlight"}>
            {t(`stays.trips.paymentResult.${result}`)}
          </Banner>
        ) : null}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold">{b.property.name}</h1>
            <p className="text-sm text-muted-foreground">
              {t("stays.trips.code", { code: b.code })}
            </p>
          </div>
          <TripStateChip state={b.state} t={t} />
        </div>

        <section className="grid gap-3 rounded-[var(--radius)] border bg-card p-5 sm:grid-cols-3">
          <div>
            <p className="text-xs text-muted-foreground">{t("stays.checkIn")}</p>
            <p className="font-medium">{fmtDate(b.checkIn, locale)}</p>
            <p className="text-xs text-muted-foreground">{b.property.checkInTime}</p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">{t("stays.checkOut")}</p>
            <p className="font-medium">{fmtDate(b.checkOut, locale)}</p>
            <p className="text-xs text-muted-foreground">{b.property.checkOutTime}</p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">{t("stays.trips.rooms")}</p>
            {b.rooms.map((r, i) => (
              <p key={i} className="font-medium">
                {r.name}
              </p>
            ))}
            <p className="text-xs text-muted-foreground">
              {t("stays.trips.guests", { n: b.adults + b.children })}
            </p>
          </div>
        </section>

        <section className="grid gap-3 rounded-[var(--radius)] border bg-card p-5">
          <h2 className="font-semibold">{t("stays.trips.payments")}</h2>
          <dl className="grid grid-cols-[1fr_auto] gap-y-1 text-sm">
            <dt className="text-muted-foreground">{t("stays.trips.total")}</dt>
            <dd className="text-right">{taka(b.stayTotal)}</dd>
            <dt className="text-muted-foreground">{t("stays.trips.paid")}</dt>
            <dd className="text-right" data-testid="trip-paid">
              {taka(b.paid)}
            </dd>
            <dt className="font-medium">{t("stays.trips.balance")}</dt>
            <dd className="text-right font-medium">{taka(b.balance)}</dd>
          </dl>
          {b.payable ? (
            <>
              {b.holdExpiresAt ? (
                <p className="text-sm text-warning">
                  {t("stays.trips.payBy", { time: fmtDateTime(b.holdExpiresAt, locale) })}
                </p>
              ) : null}
              <PayAgain bookingId={b.bookingId} amount={b.dueNow} />
            </>
          ) : null}
          {b.payments.length ? (
            <ul className="text-xs text-muted-foreground">
              {b.payments.map((p) => (
                <li key={p.tranId}>
                  {fmtDateTime(p.createdAt, locale)} · {taka(p.amount)} ·{" "}
                  {t(`stays.trips.attempt.${p.status as "pending"}`)}
                </li>
              ))}
            </ul>
          ) : null}
        </section>

        <section className="flex flex-wrap gap-3">
          {b.chatOpen && b.state !== "expired" && b.state !== "cancelled" ? (
            <Link
              href={`/stay/${b.stayToken}`}
              className="inline-flex items-center gap-2 rounded-md border bg-card px-4 py-2 text-sm hover:border-primary"
              data-testid="trip-chat"
            >
              <MessageCircleIcon className="size-4" aria-hidden />
              {t("stays.trips.chat")}
            </Link>
          ) : null}
          {b.reviewToken ? (
            <Link
              href={`/review/${b.reviewToken}`}
              className="inline-flex items-center gap-2 rounded-md border bg-card px-4 py-2 text-sm hover:border-primary"
            >
              <StarIcon className="size-4" aria-hidden />
              {t("stays.trips.review")}
            </Link>
          ) : b.reviewed ? (
            <p className="text-sm text-muted-foreground">{t("stays.trips.reviewed")}</p>
          ) : null}
          {b.property.phone ? (
            <a
              href={`tel:${b.property.phone}`}
              className="inline-flex items-center gap-2 rounded-md border bg-card px-4 py-2 text-sm hover:border-primary"
            >
              <PhoneIcon className="size-4" aria-hidden />
              {b.property.phone}
            </a>
          ) : null}
        </section>
      </div>
    </StaysChrome>
  );
}
