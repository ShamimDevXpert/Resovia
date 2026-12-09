"use client";
import { Button, formatTaka } from "@resovia/ui";
import { useSearchParams } from "next/navigation";
import * as React from "react";
import { useLocale, useT } from "@/i18n/client";

/** Stand-in for the payment gateway while no store is connected. No money moves. */
export function MockPay() {
  const t = useT();
  const locale = useLocale();
  const sp = useSearchParams();
  const tran = sp.get("tran") ?? "";
  const amount = Number(sp.get("amount") ?? 0);
  const to = sp.get("to") === "app" ? "app" : "web";
  const bookingId = sp.get("b") ?? "";
  const [busy, setBusy] = React.useState(false);

  const finish = async (outcome: "succeeded" | "failed" | "cancelled") => {
    setBusy(true);
    await fetch("/api/v1/marketplace/mock/complete", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ tranId: tran, outcome }),
    }).catch(() => null);
    const id = /^[0-9a-f-]{36}$/i.test(bookingId) ? bookingId : "";
    window.location.assign(
      to === "app"
        ? `resovia-guest://trips/${id}?payment=${outcome}`
        : `/stays/trips/${id}?payment=${outcome}`,
    );
  };

  return (
    <div
      className="grid gap-4 rounded-[var(--radius)] border bg-card p-6 shadow-sm"
      data-testid="mock-pay"
    >
      <h1 className="text-xl font-semibold">{t("stays.mock.title")}</h1>
      <p className="text-sm text-muted-foreground">{t("stays.mock.text")}</p>
      <p className="text-2xl font-semibold">{formatTaka(amount, { bangla: locale === "bn" })}</p>
      <p className="font-mono text-xs text-muted-foreground">{tran}</p>
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} onClick={() => finish("succeeded")} data-testid="mock-succeed">
          {t("stays.mock.succeed")}
        </Button>
        <Button variant="outline" disabled={busy} onClick={() => finish("failed")}>
          {t("stays.mock.fail")}
        </Button>
        <Button variant="ghost" disabled={busy} onClick={() => finish("cancelled")}>
          {t("stays.mock.cancel")}
        </Button>
      </div>
    </div>
  );
}
