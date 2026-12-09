import { formatTaka } from "@resovia/ui";
import Link from "next/link";
import { redirect } from "next/navigation";
import { fmtDate } from "@/components/comms/shared";
import { StaysChrome } from "@/components/stays/chrome";
import { TripStateChip } from "@/components/stays/trip-bits";
import type { TripCard } from "@/components/stays/types";
import { getT } from "@/i18n/server";
import { apiFetch } from "@/lib/api-server";

export const metadata = { title: "My bookings", robots: { index: false } };

const nights = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

/** Every booking the guest made on the marketplace, across properties. */
export default async function TripsPage() {
  const { status, data } = await apiFetch<{ items: TripCard[] }>("/guest/bookings");
  if (status === 401) redirect("/stays/sign-in?next=/stays/trips");
  const { t, locale } = await getT();
  const taka = (p: number) => formatTaka(p, { bangla: locale === "bn" });
  return (
    <StaysChrome t={t} signedIn>
      <div className="mx-auto max-w-3xl px-4 py-8">
        <h1 className="mb-4 text-2xl font-semibold">{t("stays.trips.title")}</h1>
        {data.items.length === 0 ? (
          <div className="rounded-[var(--radius)] border bg-card p-8 text-center">
            <p className="text-muted-foreground">{t("stays.trips.empty")}</p>
            <Link href="/stays" className="mt-3 inline-block text-primary hover:underline">
              {t("stays.trips.findStay")}
            </Link>
          </div>
        ) : (
          <ul className="grid gap-3" data-testid="trips">
            {data.items.map((b) => (
              <li key={b.bookingId}>
                <Link
                  href={`/stays/trips/${b.bookingId}`}
                  className="flex items-center gap-4 rounded-[var(--radius)] border bg-card p-4 hover:shadow-sm"
                >
                  <div className="flex-1">
                    <p className="font-semibold">{b.property.name}</p>
                    <p className="text-sm text-muted-foreground">
                      {fmtDate(b.checkIn, locale)} → {fmtDate(b.checkOut, locale)} ·{" "}
                      {t("stays.trips.nights", { n: nights(b.checkIn, b.checkOut) })} · {b.code}
                    </p>
                  </div>
                  <div className="flex flex-col items-end gap-1">
                    <TripStateChip state={b.state} t={t} />
                    <span className="text-sm">{taka(b.stayTotal)}</span>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </StaysChrome>
  );
}
