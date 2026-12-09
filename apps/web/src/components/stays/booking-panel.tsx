"use client";
import {
  amountDueNow,
  spreadParty,
  stayTotal,
  type PaymentChoice,
} from "@resovia/core/marketplace";
import { Button, Input, Label, NativeSelect, cn, formatTaka } from "@resovia/ui";
import { BedDoubleIcon, MinusIcon, PlusIcon } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import * as React from "react";
import { useLocale, useT } from "@/i18n/client";
import type { PropertyResponse } from "./types";

type Method = "any" | "bkash" | "nagad" | "card";

/**
 * Rooms for the chosen dates, the price with service charge and VAT, full or
 * partial payment, then booking: the server holds the rooms for 30 minutes
 * and sends the guest to the payment page.
 */
export function BookingPanel({ data, signedIn }: { data: PropertyResponse; signedIn: boolean }) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const result = data.availability;
  const adults = Number(search.get("adults") ?? 2) || 2;
  const children = Number(search.get("children") ?? 0) || 0;
  const [cart, setCart] = React.useState<Record<string, number>>(() => {
    const first = result?.rooms.find((r) => r.available && r.fitsParty);
    return first ? { [first.id]: Math.min(first.free, first.roomsNeeded) } : {};
  });
  const [choice, setChoice] = React.useState<PaymentChoice>(
    data.payment.allowPartial ? "partial" : "full",
  );
  const [method, setMethod] = React.useState<Method>("any");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const attemptKey = React.useRef<string | null>(null);
  const taka = (p: number) => formatTaka(p, { bangla: locale === "bn" });

  if (!result) return null;

  const chosen = result.rooms.flatMap((r) =>
    Array.from({ length: cart[r.id] ?? 0 }, () => ({
      roomTypeId: r.id,
      maxAdults: r.maxAdults,
      maxOccupancy: r.maxOccupancy,
    })),
  );
  const party = chosen.length ? spreadParty(chosen, adults, children) : null;
  const roomRevenue = result.rooms.reduce((sum, r) => sum + (cart[r.id] ?? 0) * r.subtotal, 0);
  const totals =
    roomRevenue > 0
      ? stayTotal(roomRevenue, {
          vatBps: data.property.vatBps,
          serviceChargeBps: data.property.serviceChargeBps,
          roundingUnit: data.property.roundingUnit,
        })
      : null;
  const dueNow = totals ? amountDueNow(totals.total, choice, data.payment.depositBps) : 0;
  const pct = `${Math.round(data.payment.depositBps / 100)}%`;

  const book = async (form: FormData) => {
    if (!party) return;
    if (!signedIn) {
      router.push(`/stays/sign-in?next=${encodeURIComponent(`${pathname}?${search.toString()}`)}`);
      return;
    }
    setBusy(true);
    setError(null);
    attemptKey.current ??= crypto.randomUUID();
    const res = await fetch("/api/v1/guest/bookings", {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": attemptKey.current },
      body: JSON.stringify({
        slug: data.slug,
        checkIn: result.checkIn,
        checkOut: result.checkOut,
        rooms: party,
        choice,
        method,
        returnTo: "web",
        promoCode: String(form.get("promo") ?? "").trim() || null,
        notes: String(form.get("notes") ?? "").trim() || null,
      }),
    }).catch(() => null);
    if (res?.status === 401) {
      router.push(`/stays/sign-in?next=${encodeURIComponent(`${pathname}?${search.toString()}`)}`);
      return;
    }
    const body = (await res?.json().catch(() => null)) as {
      bookingId?: string;
      payment?: { redirectUrl: string } | null;
      error?: { message?: string };
    } | null;
    if (!res?.ok || !body?.bookingId) {
      setBusy(false);
      attemptKey.current = null;
      setError(body?.error?.message ?? t("stays.failed"));
      return;
    }
    window.location.assign(body.payment?.redirectUrl ?? `/stays/trips/${body.bookingId}`);
  };

  return (
    <form action={book} className="flex flex-col gap-4" data-testid="booking-panel">
      <div className="flex flex-col gap-3">
        {result.rooms.map((r) => {
          const n = cart[r.id] ?? 0;
          return (
            <div
              key={r.id}
              className={cn(
                "flex flex-col gap-3 rounded-[var(--radius)] border bg-card p-4 sm:flex-row sm:items-center",
                !r.available && "opacity-60",
              )}
              data-testid="room-option"
            >
              <div className="flex flex-1 items-start gap-3">
                <BedDoubleIcon className="mt-0.5 size-5 text-primary" aria-hidden />
                <div>
                  <p className="font-medium">{r.name}</p>
                  <p className="text-sm text-muted-foreground">
                    {t("stays.sleeps", { n: r.maxOccupancy })} ·{" "}
                    {t("stays.roomFor", { nights: result.nights })}
                  </p>
                  {!r.available ? (
                    <p className="text-sm text-danger">{t("stays.soldOut")}</p>
                  ) : null}
                </div>
              </div>
              <p className="font-semibold sm:w-32 sm:text-right">{taka(r.subtotal)}</p>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="icon"
                  variant="outline"
                  aria-label={t("stays.removeRoom")}
                  disabled={n === 0}
                  onClick={() => setCart({ ...cart, [r.id]: n - 1 })}
                >
                  <MinusIcon className="size-4" />
                </Button>
                <span className="w-6 text-center tabular-nums" data-testid="room-count">
                  {n}
                </span>
                <Button
                  type="button"
                  size="icon"
                  variant="outline"
                  aria-label={t("stays.addRoom")}
                  disabled={!r.available || n >= r.free}
                  onClick={() => setCart({ ...cart, [r.id]: n + 1 })}
                >
                  <PlusIcon className="size-4" />
                </Button>
              </div>
            </div>
          );
        })}
      </div>

      {chosen.length > 0 && !party ? (
        <p className="text-sm text-danger">{t("stays.notEnoughRooms")}</p>
      ) : null}

      {totals && party ? (
        <div className="grid gap-4 rounded-[var(--radius)] border bg-card p-4">
          <h3 className="font-semibold">{t("stays.summary")}</h3>
          <dl className="grid grid-cols-[1fr_auto] gap-y-1 text-sm">
            <dt className="text-muted-foreground">{t("stays.roomPrice")}</dt>
            <dd className="text-right">{taka(totals.roomRevenue)}</dd>
            <dt className="text-muted-foreground">{t("stays.serviceCharge")}</dt>
            <dd className="text-right">{taka(totals.serviceCharge)}</dd>
            <dt className="text-muted-foreground">{t("stays.vat")}</dt>
            <dd className="text-right">{taka(totals.vat)}</dd>
            <dt className="font-semibold">{t("stays.total")}</dt>
            <dd className="text-right font-semibold" data-testid="stay-total">
              {taka(totals.total)}
            </dd>
          </dl>
          <p className="text-xs text-muted-foreground">{t("stays.totalHint")}</p>

          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-medium">{t("stays.payNow")}</legend>
            <label className="flex cursor-pointer items-start gap-3 rounded-md border p-3 has-[:checked]:border-primary">
              <input
                type="radio"
                name="choice"
                checked={choice === "full"}
                onChange={() => setChoice("full")}
              />
              <span>
                <span className="font-medium">{t("stays.payFull")}</span>
                <span className="block text-sm text-muted-foreground">
                  {t("stays.payFullHint")}
                </span>
              </span>
            </label>
            {data.payment.allowPartial ? (
              <label className="flex cursor-pointer items-start gap-3 rounded-md border p-3 has-[:checked]:border-primary">
                <input
                  type="radio"
                  name="choice"
                  checked={choice === "partial"}
                  onChange={() => setChoice("partial")}
                  data-testid="pay-partial"
                />
                <span>
                  <span className="font-medium">{t("stays.payPart", { pct })}</span>
                  <span className="block text-sm text-muted-foreground">
                    {t("stays.payPartHint", {
                      amount: taka(amountDueNow(totals.total, "partial", data.payment.depositBps)),
                    })}
                  </span>
                </span>
              </label>
            ) : null}
          </fieldset>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="method">{t("stays.method")}</Label>
              <NativeSelect
                id="method"
                value={method}
                onChange={(e) => setMethod(e.target.value as Method)}
              >
                {(["any", "bkash", "nagad", "card"] as const).map((m) => (
                  <option key={m} value={m}>
                    {t(`stays.methods.${m}`)}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="promo">{t("stays.promo")}</Label>
              <Input id="promo" name="promo" maxLength={40} />
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="notes">{t("stays.notes")}</Label>
            <Input id="notes" name="notes" maxLength={500} />
          </div>
          {error ? (
            <p className="text-sm text-danger" role="alert">
              {error}
            </p>
          ) : null}
          {data.bookingEnabled ? (
            <Button type="submit" disabled={busy} data-testid="book-and-pay">
              {busy
                ? t("stays.booking")
                : signedIn
                  ? t("stays.book", { amount: taka(dueNow) })
                  : t("stays.signInToBook")}
            </Button>
          ) : (
            <p className="text-sm text-muted-foreground">{t("stays.bookingPaused")}</p>
          )}
          <p className="text-xs text-muted-foreground">{t("stays.holdNote")}</p>
        </div>
      ) : null}
    </form>
  );
}
