"use client";
import { ACCENT_HEX, MAX_ONLINE_NIGHTS, MAX_ONLINE_ROOMS } from "@resovia/core/website";
import { cn, formatTaka } from "@resovia/ui";
import { BedDoubleIcon, CheckCircle2Icon, MinusIcon, PlusIcon } from "lucide-react";
import * as React from "react";
import type { PublicSiteData, SearchResult } from "@/components/comms/types";
import type { MessageKey } from "@/i18n";
import { useLocale, useT } from "@/i18n/client";
import { pick, THEME } from "./site-theme";

type Query = { checkIn: string; checkOut: string; adults: number; children: number; promo: string };
type Booked = { code: string; total: number; stayUrl: string };

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/**
 * The booking engine. Search asks the server, which checks the same
 * availability as the front desk (closed dates, minimum stay, rooms already
 * taken); booking is confirmed at once and lands in the calendar.
 */
export function BookingEngine({
  data,
  kind,
  name,
  base,
  initial,
  preselect,
}: {
  data: PublicSiteData;
  kind: "subdomain" | "custom";
  name: string;
  base: string;
  initial: Partial<Query>;
  preselect: string | null;
}) {
  const t = useT();
  const locale = useLocale();
  const theme = THEME[data.content.theme];
  const accent = ACCENT_HEX[data.content.accent];
  const api = `/api/v1/public/sites/${kind}/${encodeURIComponent(name)}`;
  const [q, setQ] = React.useState<Query>({
    checkIn: initial.checkIn ?? data.today,
    checkOut: initial.checkOut ?? addDays(initial.checkIn ?? data.today, 1),
    adults: initial.adults ?? 2,
    children: initial.children ?? 0,
    promo: initial.promo ?? "",
  });
  const [result, setResult] = React.useState<SearchResult | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [cart, setCart] = React.useState<Record<string, number>>({});
  const [booked, setBooked] = React.useState<Booked | null>(null);
  const [submitting, setSubmitting] = React.useState(false);

  const search = React.useCallback(
    async (query: Query) => {
      setLoading(true);
      setError(null);
      const p = new URLSearchParams({
        checkIn: query.checkIn,
        checkOut: query.checkOut,
        adults: String(query.adults),
        children: String(query.children),
      });
      const res = await fetch(`${api}/availability?${p}`).catch(() => null);
      setLoading(false);
      if (!res?.ok) {
        const body = (await res?.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setResult(null);
        setError(body?.error?.message ?? t("site.searchFailed"));
        return;
      }
      const r = (await res.json()) as SearchResult;
      setResult(r);
      const pre = preselect && r.rooms.find((x) => x.id === preselect && x.available);
      setCart(pre ? { [pre.id]: Math.min(pre.free, pre.roomsNeeded) } : {});
    },
    [api, preselect, t],
  );

  React.useEffect(() => {
    if (initial.checkIn && initial.checkOut) void search(q);
    // Only on first load with dates from the home page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const roomsInCart = Object.values(cart).reduce((a, b) => a + b, 0);
  const subtotal = result
    ? result.rooms.reduce((sum, r) => sum + (cart[r.id] ?? 0) * r.subtotal, 0)
    : 0;
  const capacity = result
    ? result.rooms.reduce((sum, r) => sum + (cart[r.id] ?? 0) * r.maxOccupancy, 0)
    : 0;
  const party = q.adults + q.children;
  const enoughRooms = roomsInCart > 0 && capacity >= party && q.adults >= roomsInCart;

  const book = async (form: FormData) => {
    if (!result) return;
    setSubmitting(true);
    setError(null);
    // Spread the party over the chosen rooms: at least one adult in each.
    const rooms: { roomTypeId: string; adults: number; children: number }[] = [];
    for (const r of result.rooms)
      for (let i = 0; i < (cart[r.id] ?? 0); i += 1)
        rooms.push({ roomTypeId: r.id, adults: 1, children: 0 });
    let adultsLeft = q.adults - rooms.length;
    let childrenLeft = q.children;
    for (const room of rooms) {
      const type = result.rooms.find((r) => r.id === room.roomTypeId)!;
      const addA = Math.min(adultsLeft, type.maxAdults - 1, type.maxOccupancy - 1);
      room.adults += addA;
      adultsLeft -= addA;
      const addC = Math.min(childrenLeft, type.maxOccupancy - room.adults);
      room.children += addC;
      childrenLeft -= addC;
    }
    const res = await fetch(`${api}/bookings`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        checkIn: result.checkIn,
        checkOut: result.checkOut,
        rooms,
        promoCode: q.promo.trim() || null,
        notes: String(form.get("notes") ?? "").trim() || null,
        website: String(form.get("website") ?? ""),
        guest: {
          fullName: String(form.get("fullName") ?? "").trim(),
          phone: String(form.get("phone") ?? "").trim(),
          email: String(form.get("email") ?? "").trim(),
          language: locale,
        },
      }),
    }).catch(() => null);
    setSubmitting(false);
    const body = (await res?.json().catch(() => null)) as
      | (Booked & { error?: { code: string; message: string; details?: { reason?: string } } })
      | null;
    if (!res?.ok || !body) {
      const reason = body?.error?.details?.reason;
      setError(
        reason
          ? t(`site.refused.${reason}` as MessageKey)
          : (body?.error?.message ?? t("site.bookFailed")),
      );
      if (reason) void search(q);
      return;
    }
    setBooked(body);
    window.scrollTo({ top: 0 });
  };

  if (booked) {
    return (
      <div
        className="mx-auto flex max-w-xl flex-col items-center gap-4 px-4 py-20 text-center"
        data-testid="booking-done"
      >
        <CheckCircle2Icon className="size-14" style={{ color: accent }} />
        <h1 className={cn("text-3xl", theme.heading)}>{t("site.bookedTitle")}</h1>
        <p className="text-slate-600">{t("site.bookedText", { code: booked.code })}</p>
        <div className={cn("w-full p-5 text-left", theme.card)}>
          <Row label={t("site.bookingCode")} value={booked.code} />
          <Row label={t("site.dates")} value={`${result?.checkIn} → ${result?.checkOut}`} />
          <Row label={t("site.total")} value={formatTaka(booked.total)} />
          <Row label={t("site.payment")} value={t("site.payAtProperty")} />
        </div>
        <a
          href={booked.stayUrl}
          className={cn("px-6 py-3 font-medium text-white", theme.button)}
          style={{ background: accent }}
        >
          {t("site.openStayPage")}
        </a>
        <p className="text-xs text-slate-500">{t("site.stayPageHint")}</p>
      </div>
    );
  }

  return (
    <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 lg:grid-cols-[1fr_22rem]">
      <div className="flex flex-col gap-6">
        <h1 className={cn("text-3xl", theme.heading)}>{t("site.bookTitle")}</h1>
        <form
          className={cn("grid gap-3 p-4 sm:grid-cols-5", theme.card)}
          onSubmit={(e) => {
            e.preventDefault();
            void search(q);
          }}
        >
          <Input label={t("site.checkIn")}>
            <input
              type="date"
              required
              min={data.today}
              value={q.checkIn}
              onChange={(e) => {
                const checkIn = e.target.value;
                setQ((x) => ({
                  ...x,
                  checkIn,
                  checkOut: x.checkOut > checkIn ? x.checkOut : addDays(checkIn, 1),
                }));
              }}
            />
          </Input>
          <Input label={t("site.checkOut")}>
            <input
              type="date"
              required
              min={addDays(q.checkIn, 1)}
              max={addDays(q.checkIn, MAX_ONLINE_NIGHTS)}
              value={q.checkOut}
              onChange={(e) => setQ((x) => ({ ...x, checkOut: e.target.value }))}
            />
          </Input>
          <Input label={t("site.adults")}>
            <input
              type="number"
              min={1}
              max={20}
              value={q.adults}
              onChange={(e) => setQ((x) => ({ ...x, adults: Math.max(1, Number(e.target.value)) }))}
            />
          </Input>
          <Input label={t("site.children")}>
            <input
              type="number"
              min={0}
              max={10}
              value={q.children}
              onChange={(e) =>
                setQ((x) => ({ ...x, children: Math.max(0, Number(e.target.value)) }))
              }
            />
          </Input>
          <button
            type="submit"
            disabled={loading}
            className={cn(
              "self-end px-4 py-2.5 font-medium text-white disabled:opacity-60",
              theme.button,
            )}
            style={{ background: accent }}
          >
            {loading ? t("site.searching") : t("site.search")}
          </button>
        </form>
        {error && (
          <p role="alert" className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </p>
        )}
        {result &&
          result.rooms.map((r) => {
            const n = cart[r.id] ?? 0;
            const max = Math.min(r.free, MAX_ONLINE_ROOMS - roomsInCart + n);
            return (
              <article
                key={r.id}
                data-testid={`room-${r.id}`}
                className={cn(
                  "flex flex-col overflow-hidden sm:flex-row",
                  theme.card,
                  !r.available && "opacity-70",
                )}
              >
                {r.imageUrls[0] ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={r.imageUrls[0]} alt="" className="aspect-[4/3] object-cover sm:w-56" />
                ) : (
                  <div
                    className="grid aspect-[4/3] place-items-center sm:w-56"
                    style={{ background: `${accent}14` }}
                  >
                    <BedDoubleIcon className="size-10" style={{ color: accent }} />
                  </div>
                )}
                <div className="flex flex-1 flex-col gap-2 p-5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <h2 className={cn("text-lg", theme.heading)}>{r.name}</h2>
                    {r.available && (
                      <div className="text-right">
                        <div className="text-lg font-semibold">{formatTaka(r.subtotal)}</div>
                        <div className="text-xs text-slate-500">
                          {t("site.forNights", { n: result.nights })}
                        </div>
                      </div>
                    )}
                  </div>
                  <p className="line-clamp-2 text-sm text-slate-600">
                    {pick(r.description, locale)}
                  </p>
                  <p className="text-xs text-slate-500">
                    {t("site.sleeps", { n: r.maxOccupancy })}
                    {r.available && r.free <= 3 && ` · ${t("site.fewLeft", { n: r.free })}`}
                  </p>
                  <div className="mt-auto flex items-center justify-between gap-2 pt-2">
                    {r.available ? (
                      <>
                        <span className="text-xs text-slate-500">
                          {!r.fitsParty && t("site.needRooms", { n: r.roomsNeeded })}
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            aria-label={t("site.fewer")}
                            disabled={n === 0}
                            onClick={() => setCart((c) => ({ ...c, [r.id]: n - 1 }))}
                            className="grid size-8 place-items-center rounded-full border disabled:opacity-40"
                          >
                            <MinusIcon className="size-4" />
                          </button>
                          <span
                            className="w-16 text-center text-sm tabular-nums"
                            data-testid="room-count"
                          >
                            {t("site.roomsN", { n })}
                          </span>
                          <button
                            type="button"
                            aria-label={t("site.more")}
                            disabled={n >= max}
                            onClick={() => setCart((c) => ({ ...c, [r.id]: n + 1 }))}
                            className="grid size-8 place-items-center rounded-full border text-white disabled:opacity-40"
                            style={{ background: accent }}
                          >
                            <PlusIcon className="size-4" />
                          </button>
                        </div>
                      </>
                    ) : (
                      <span className="text-sm font-medium text-red-700">
                        {r.reason === "min_stay"
                          ? t("site.minStay", { n: r.minStay })
                          : r.reason === "closed"
                            ? t("site.closed")
                            : t("site.soldOut")}
                      </span>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        {result && result.rooms.length === 0 && (
          <p className="text-slate-600">{t("site.noRooms")}</p>
        )}
      </div>

      <aside className="lg:sticky lg:top-24 lg:self-start">
        <form
          className={cn("flex flex-col gap-3 p-5", theme.card)}
          onSubmit={(e) => {
            e.preventDefault();
            void book(new FormData(e.currentTarget));
          }}
        >
          <h2 className={cn("text-lg", theme.heading)}>{t("site.yourStay")}</h2>
          {!result || roomsInCart === 0 ? (
            <p className="text-sm text-slate-500">{t("site.pickRooms")}</p>
          ) : (
            <>
              <div className="text-sm">
                {result.rooms
                  .filter((r) => cart[r.id])
                  .map((r) => (
                    <Row
                      key={r.id}
                      label={`${cart[r.id]} × ${r.name}`}
                      value={formatTaka(cart[r.id]! * r.subtotal)}
                    />
                  ))}
                <Row label={t("site.subtotal")} value={formatTaka(subtotal)} strong />
                <p className="mt-1 text-xs text-slate-500">
                  {data.property.vatBps || data.property.serviceChargeBps
                    ? t("site.taxesExtra")
                    : t("site.noTaxes")}
                </p>
              </div>
              {!enoughRooms && (
                <p className="text-sm text-amber-700">{t("site.notEnoughRooms", { n: party })}</p>
              )}
            </>
          )}
          <Input label={t("site.promo")}>
            <input
              value={q.promo}
              maxLength={40}
              onChange={(e) => setQ((x) => ({ ...x, promo: e.target.value.toUpperCase() }))}
            />
          </Input>
          <Input label={t("site.fullName")}>
            <input name="fullName" required minLength={2} maxLength={120} autoComplete="name" />
          </Input>
          <Input label={t("site.phone")}>
            <input
              name="phone"
              required
              type="tel"
              minLength={6}
              maxLength={30}
              autoComplete="tel"
            />
          </Input>
          <Input label={t("site.emailOptional")}>
            <input name="email" type="email" maxLength={200} autoComplete="email" />
          </Input>
          <Input label={t("site.notes")}>
            <textarea name="notes" rows={2} maxLength={500} />
          </Input>
          {/* Honeypot: hidden from people, filled by bots. */}
          <input name="website" tabIndex={-1} autoComplete="off" className="hidden" aria-hidden />
          <p className="text-xs text-slate-500">{t("site.payAtPropertyHint")}</p>
          <button
            type="submit"
            disabled={!enoughRooms || submitting}
            className={cn("px-4 py-3 font-medium text-white disabled:opacity-50", theme.button)}
            style={{ background: accent }}
          >
            {submitting ? t("site.booking") : t("site.confirmBooking")}
          </button>
          <a href={base || "/"} className="text-center text-xs text-slate-500 hover:underline">
            {t("site.backHome")}
          </a>
        </form>
      </aside>
    </div>
  );
}

function Input({ label, children }: { label: string; children: React.ReactElement }) {
  return (
    <label className="flex flex-col gap-1 text-xs text-slate-500">
      {label}
      {React.cloneElement(children as React.ReactElement<{ className?: string }>, {
        className:
          "rounded-md border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-[var(--site-accent)]",
      })}
    </label>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div
      className={cn(
        "flex justify-between gap-3 py-1",
        strong && "mt-1 border-t pt-2 font-semibold",
      )}
    >
      <span className={strong ? "" : "text-slate-600"}>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}
