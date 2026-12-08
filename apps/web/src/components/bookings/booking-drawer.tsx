"use client";
import { Banner, Button, Input, Label, NativeSelect, cn } from "@resovia/ui";
import { Sheet, SheetClose, SheetContent, SheetTitle } from "@resovia/ui/primitives/sheet";
import { Search, Sparkles, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { useLocale, useT } from "@/i18n/client";
import { api, toPaisa, type Quote } from "./api";
import { addDays, diffDays, money } from "./format";
import { useToast } from "./toast";

type RoomType = { id: string; name: string };
type GuestHit = { id: string; fullName: string; phone: string | null; isVip: boolean };
const SOURCES = ["phone", "direct", "website", "ota", "agent", "corporate"] as const;
const METHODS = ["cash", "bkash", "nagad", "rocket", "card", "bank", "other"] as const;

export type DrawerMode = "new" | "walk_in";

/**
 * New booking and Walk-in: dates, room type with live price and free count,
 * room (suggested with reasons, auto, or No room), guest, rate, promo code
 * and deposit. Walk-ins arrive today and are checked in on save.
 */
export function BookingDrawer({
  propertyId,
  today,
  mode,
  open,
  onOpenChange,
  initial,
  onCreated,
}: {
  propertyId: string;
  today: string;
  mode: DrawerMode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initial?: { roomTypeId?: string; roomId?: string; checkIn?: string };
  onCreated?: (created: { id: string; code: string }) => void;
}) {
  const t = useT();
  const locale = useLocale();
  const toast = useToast();
  const router = useRouter();
  const walkIn = mode === "walk_in";

  const [types, setTypes] = useState<RoomType[]>([]);
  const [checkIn, setCheckIn] = useState(initial?.checkIn ?? today);
  const [checkOut, setCheckOut] = useState(addDays(initial?.checkIn ?? today, 1));
  const [roomTypeId, setRoomTypeId] = useState(initial?.roomTypeId ?? "");
  const [roomChoice, setRoomChoice] = useState<string>(initial?.roomId ?? "auto");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [guestQuery, setGuestQuery] = useState("");
  const [guestHits, setGuestHits] = useState<GuestHit[]>([]);
  const [guest, setGuest] = useState<GuestHit | null>(null);
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [adults, setAdults] = useState(1);
  const [children, setChildren] = useState(0);
  const [rate, setRate] = useState("");
  const [promo, setPromo] = useState("");
  const [source, setSource] = useState<(typeof SOURCES)[number]>("phone");
  const [deposit, setDeposit] = useState("");
  const [method, setMethod] = useState<(typeof METHODS)[number]>("cash");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setCheckIn(initial?.checkIn ?? today);
    setCheckOut(addDays(initial?.checkIn ?? today, 1));
    setRoomChoice(initial?.roomId ?? "auto");
    if (initial?.roomTypeId) setRoomTypeId(initial.roomTypeId);
    void api<RoomType[]>(`/properties/${propertyId}/room-types`).then((r) => {
      if (!r.ok) return;
      setTypes(r.data);
      setRoomTypeId((current) => current || initial?.roomTypeId || r.data[0]?.id || "");
    });
  }, [open, propertyId, today, initial]);

  const effectiveCheckIn = walkIn ? today : checkIn;
  const nights = Math.max(0, diffDays(effectiveCheckIn, checkOut));

  useEffect(() => {
    if (!open || !roomTypeId || nights < 1) return setQuote(null);
    const q = new URLSearchParams({ roomTypeId, checkIn: effectiveCheckIn, checkOut });
    if (guest) q.set("guestId", guest.id);
    let live = true;
    void api<Quote>(`/properties/${propertyId}/quote?${q}`).then((r) => {
      if (live) setQuote(r.ok ? r.data : null);
    });
    return () => {
      live = false;
    };
  }, [open, propertyId, roomTypeId, effectiveCheckIn, checkOut, nights, guest]);

  useEffect(() => {
    if (guestQuery.trim().length < 2) return setGuestHits([]);
    const timer = setTimeout(() => {
      void api<GuestHit[]>(
        `/properties/${propertyId}/guests?q=${encodeURIComponent(guestQuery)}`,
      ).then((r) => setGuestHits(r.ok ? r.data : []));
    }, 250);
    return () => clearTimeout(timer);
  }, [guestQuery, propertyId]);

  const nightlyRates = useMemo(() => {
    if (!quote) return [];
    return rate.trim() ? quote.nightlyRates.map(() => toPaisa(rate)) : quote.nightlyRates;
  }, [quote, rate]);
  const subtotal = nightlyRates.reduce((a, b) => a + b, 0);
  const blocked = quote && (quote.soldOutNights.length > 0 || quote.closedNights.length > 0);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!guest && !fullName.trim()) return setError(t("bookings.drawer.fullName"));
    setSaving(true);
    const res = await api<{ id: string; code: string }>(`/properties/${propertyId}/bookings`, {
      method: "POST",
      body: {
        guest: guest
          ? { id: guest.id }
          : { fullName: fullName.trim(), phone: phone.trim() || null },
        source: walkIn ? "walk_in" : source,
        // A walk-in is created confirmed and finished on the check-in panel (ID, folio, payment).
        status: "confirmed",
        adults,
        children,
        promoCode: promo.trim() || null,
        rooms: [
          {
            roomTypeId,
            roomId: roomChoice === "none" ? null : roomChoice,
            checkIn: effectiveCheckIn,
            checkOut,
            adults,
            children,
            ...(rate.trim() ? { nightlyRates } : {}),
          },
        ],
        deposit: deposit.trim() ? { amount: toPaisa(deposit), method } : null,
        depositDue: deposit.trim() ? toPaisa(deposit) : 0,
      },
    });
    setSaving(false);
    if (!res.ok) {
      const known = res.error.code === "no_availability" || res.error.code === "room_unavailable";
      return setError(
        known ? t(`bookings.error.${res.error.code as "no_availability"}`) : res.error.message,
      );
    }
    toast({ tone: "success", text: t("bookings.drawer.created", { code: res.data.code }) });
    onOpenChange(false);
    setGuest(null);
    setFullName("");
    setPhone("");
    setRate("");
    setDeposit("");
    setPromo("");
    onCreated?.(res.data);
    if (walkIn) {
      router.push(`/bookings/${res.data.id}?walkIn=1`);
      return;
    }
    router.refresh();
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-[30rem] overflow-y-auto bg-card"
        aria-describedby={undefined}
      >
        <form onSubmit={submit} className="flex min-h-full flex-col" data-testid="booking-drawer">
          <div className="flex items-center justify-between border-b px-5 py-4">
            <SheetTitle className="text-lg font-semibold">
              {walkIn ? t("bookings.drawer.walkInTitle") : t("bookings.drawer.newTitle")}
            </SheetTitle>
            <SheetClose asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={t("bookings.move.cancel")}
              >
                <X />
              </Button>
            </SheetClose>
          </div>

          <div className="flex flex-1 flex-col gap-5 px-5 py-5">
            <fieldset className="grid grid-cols-2 gap-3">
              <legend className="mb-2 text-sm font-medium">{t("bookings.drawer.dates")}</legend>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="bk-in">{t("bookings.drawer.arrival")}</Label>
                <Input
                  id="bk-in"
                  type="date"
                  value={effectiveCheckIn}
                  min={today}
                  disabled={walkIn}
                  onChange={(e) => {
                    setCheckIn(e.target.value);
                    if (e.target.value >= checkOut) setCheckOut(addDays(e.target.value, 1));
                  }}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="bk-out">{t("bookings.drawer.departure")}</Label>
                <Input
                  id="bk-out"
                  type="date"
                  value={checkOut}
                  min={addDays(effectiveCheckIn, 1)}
                  onChange={(e) => setCheckOut(e.target.value)}
                />
              </div>
              <p className="col-span-2 text-xs text-muted-foreground">
                {t("bookings.drawer.nights", { n: nights })}
              </p>
            </fieldset>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="bk-type">{t("bookings.drawer.roomType")}</Label>
              <NativeSelect
                id="bk-type"
                value={roomTypeId}
                onChange={(e) => {
                  setRoomTypeId(e.target.value);
                  setRoomChoice("auto");
                }}
              >
                {types.map((type) => (
                  <option key={type.id} value={type.id}>
                    {type.name}
                  </option>
                ))}
              </NativeSelect>
              {quote && (
                <p className="text-xs text-muted-foreground" data-testid="quote-summary">
                  {money(quote.nightlyRates[0] ?? 0, locale)} ·{" "}
                  {t("bookings.drawer.freeRooms", { n: quote.free })}
                  {quote.minStay > 1 && ` · ${t("bookings.drawer.minStay", { n: quote.minStay })}`}
                </p>
              )}
              {quote && quote.soldOutNights.length > 0 && (
                <Banner tone="danger">
                  {t("bookings.drawer.soldOut", { dates: quote.soldOutNights.join(", ") })}
                </Banner>
              )}
              {quote && quote.closedNights.length > 0 && (
                <Banner tone="highlight">
                  {t("bookings.drawer.closedOn", { dates: quote.closedNights.join(", ") })}
                </Banner>
              )}
            </div>

            <div className="flex flex-col gap-2">
              <span className="text-sm font-medium">{t("bookings.drawer.roomChoice")}</span>
              <div
                className="flex flex-wrap gap-2"
                role="radiogroup"
                aria-label={t("bookings.drawer.roomChoice")}
              >
                {[
                  { value: "auto", label: t("bookings.drawer.autoRoom") },
                  ...(walkIn ? [] : [{ value: "none", label: t("bookings.drawer.noRoomLane") }]),
                  ...(quote?.rooms ?? [])
                    .slice(0, 6)
                    .map((r) => ({ value: r.roomId, label: r.number })),
                ].map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={roomChoice === option.value}
                    onClick={() => setRoomChoice(option.value)}
                    className={cn(
                      "rounded-lg border px-3 py-1.5 text-sm",
                      roomChoice === option.value
                        ? "border-primary bg-primary/10 text-primary"
                        : "hover:bg-muted",
                    )}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              {quote?.rooms[0] && (
                <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
                  <Sparkles className="mt-0.5 size-3.5 shrink-0 text-accent" />
                  <span>
                    {t("bookings.drawer.suggested")}: {quote.rooms[0].number}
                    {quote.rooms[0].reasons.length > 0 &&
                      ` (${quote.rooms[0].reasons.map((r) => t(`bookings.drawer.reasons.${r as "ready_now"}`)).join(", ")})`}
                  </span>
                </p>
              )}
            </div>

            <div className="flex flex-col gap-2">
              <span className="text-sm font-medium">{t("bookings.drawer.guest")}</span>
              {guest ? (
                <div className="flex items-center justify-between rounded-lg border px-3 py-2 text-sm">
                  <span>
                    {guest.fullName}{" "}
                    {guest.phone && <span className="text-muted-foreground">· {guest.phone}</span>}
                  </span>
                  <Button type="button" variant="ghost" size="sm" onClick={() => setGuest(null)}>
                    <X />
                  </Button>
                </div>
              ) : (
                <>
                  <div className="relative">
                    <Search className="absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
                    <Input
                      className="pl-8"
                      placeholder={t("bookings.drawer.findGuest")}
                      value={guestQuery}
                      onChange={(e) => setGuestQuery(e.target.value)}
                      aria-label={t("bookings.drawer.findGuest")}
                    />
                    {guestHits.length > 0 && (
                      <ul className="absolute z-10 mt-1 w-full rounded-lg border bg-popover py-1 shadow-md">
                        {guestHits.map((hit) => (
                          <li key={hit.id}>
                            <button
                              type="button"
                              className="w-full px-3 py-1.5 text-left text-sm hover:bg-muted"
                              onClick={() => {
                                setGuest(hit);
                                setGuestQuery("");
                                setGuestHits([]);
                              }}
                            >
                              {hit.fullName}{" "}
                              <span className="text-muted-foreground">{hit.phone}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor="bk-name">{t("bookings.drawer.fullName")}</Label>
                      <Input
                        id="bk-name"
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor="bk-phone">{t("bookings.drawer.phone")}</Label>
                      <Input
                        id="bk-phone"
                        type="tel"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="+8801…"
                      />
                    </div>
                  </div>
                </>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="bk-adults">{t("bookings.drawer.adults")}</Label>
                  <Input
                    id="bk-adults"
                    type="number"
                    min={1}
                    max={20}
                    value={adults}
                    onChange={(e) => setAdults(Number(e.target.value) || 1)}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="bk-children">{t("bookings.drawer.children")}</Label>
                  <Input
                    id="bk-children"
                    type="number"
                    min={0}
                    max={20}
                    value={children}
                    onChange={(e) => setChildren(Number(e.target.value) || 0)}
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="bk-rate">{t("bookings.drawer.rate")}</Label>
                <Input
                  id="bk-rate"
                  inputMode="decimal"
                  placeholder={quote ? String((quote.nightlyRates[0] ?? 0) / 100) : ""}
                  value={rate}
                  onChange={(e) => setRate(e.target.value.replace(/[^\d.]/g, ""))}
                />
                <p className="text-xs text-muted-foreground">{t("bookings.drawer.rateHint")}</p>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="bk-promo">{t("bookings.drawer.discount")}</Label>
                <Input
                  id="bk-promo"
                  value={promo}
                  onChange={(e) => setPromo(e.target.value.toUpperCase())}
                />
              </div>
              {!walkIn && (
                <div className="col-span-2 flex flex-col gap-1.5">
                  <Label htmlFor="bk-source">{t("bookings.drawer.source")}</Label>
                  <NativeSelect
                    id="bk-source"
                    value={source}
                    onChange={(e) => setSource(e.target.value as typeof source)}
                  >
                    {SOURCES.map((s) => (
                      <option key={s} value={s}>
                        {t(`bookings.source.${s}`)}
                      </option>
                    ))}
                  </NativeSelect>
                </div>
              )}
            </div>

            <fieldset className="grid grid-cols-2 gap-3">
              <legend className="mb-2 text-sm font-medium">{t("bookings.drawer.deposit")}</legend>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="bk-deposit">{t("bookings.drawer.depositAmount")}</Label>
                <Input
                  id="bk-deposit"
                  inputMode="decimal"
                  value={deposit}
                  onChange={(e) => setDeposit(e.target.value.replace(/[^\d.]/g, ""))}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="bk-method">{t("bookings.drawer.depositMethod")}</Label>
                <NativeSelect
                  id="bk-method"
                  value={method}
                  onChange={(e) => setMethod(e.target.value as typeof method)}
                >
                  {METHODS.map((m) => (
                    <option key={m} value={m}>
                      {t(`bookings.method.${m}`)}
                    </option>
                  ))}
                </NativeSelect>
              </div>
            </fieldset>

            {error && (
              <div data-testid="drawer-error">
                <Banner tone="danger">{error}</Banner>
              </div>
            )}
          </div>

          <div className="sticky bottom-0 flex items-center justify-between gap-3 border-t bg-card px-5 py-4">
            <div className="text-sm">
              <div className="text-muted-foreground">{t("bookings.drawer.total")}</div>
              <div className="text-lg font-semibold" data-testid="drawer-total">
                {money(subtotal, locale)}
              </div>
            </div>
            <Button
              type="submit"
              disabled={saving || !roomTypeId || nights < 1 || Boolean(blocked)}
            >
              {saving
                ? t("bookings.drawer.saving")
                : walkIn
                  ? t("bookings.drawer.saveWalkIn")
                  : t("bookings.drawer.save")}
            </Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
