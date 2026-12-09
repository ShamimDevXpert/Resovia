"use client";
import { Button, formatTaka } from "@resovia/ui";
import * as React from "react";
import { useLocale, useT } from "@/i18n/client";

/** Retry paying a held booking (a new gateway attempt for the same amount). */
export function PayAgain({ bookingId, amount }: { bookingId: string; amount: number }) {
  const t = useT();
  const locale = useLocale();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  return (
    <div className="grid gap-2">
      <Button
        disabled={busy}
        data-testid="pay-again"
        onClick={async () => {
          setBusy(true);
          setError(null);
          const res = await fetch(`/api/v1/guest/bookings/${bookingId}/pay`, {
            method: "POST",
            headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
            body: JSON.stringify({ method: "any", returnTo: "web" }),
          }).catch(() => null);
          const body = (await res?.json().catch(() => null)) as {
            redirectUrl?: string;
            error?: { message?: string };
          } | null;
          if (!res?.ok || !body?.redirectUrl) {
            setBusy(false);
            setError(body?.error?.message ?? t("stays.failed"));
            return;
          }
          window.location.assign(body.redirectUrl);
        }}
      >
        {t("stays.trips.pay", { amount: formatTaka(amount, { bangla: locale === "bn" }) })}
      </Button>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
    </div>
  );
}
