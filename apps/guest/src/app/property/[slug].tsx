import type { PaymentChoice } from "@resovia/core/marketplace";
import { randomUUID } from "expo-crypto";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Image, ScrollView, StyleSheet, View } from "react-native";
import { BackButton } from "../../components/back";
import { StayForm } from "../../components/stay-form";
import {
  Banner,
  Button,
  Card,
  Chip,
  Field,
  Loading,
  Screen,
  Segmented,
  SectionLabel,
  Stepper,
  Txt,
} from "../../components/ui";
import { ApiError } from "../../lib/api";
import {
  initialCart,
  quoteCart,
  setCount,
  stayQuery,
  todayInDhaka,
  type Cart,
} from "../../lib/guest";
import { useLoad } from "../../lib/hooks";
import { useI18n } from "../../lib/i18n";
import { openPayment } from "../../lib/pay";
import { useSession } from "../../lib/session";
import { stayFromParams, stayParams } from "../../lib/stay-params";
import { taka } from "../../lib/format";
import { colors } from "../../lib/theme";
import type { BookingCreated, PropertyResponse } from "../../lib/types";

type Method = "any" | "bkash" | "nagad" | "card";

/** A property: photos, rooms with prices for the stay, reviews, and booking with full or partial payment. */
export default function PropertyScreen() {
  const params = useLocalSearchParams<{
    slug: string;
    checkIn?: string;
    nights?: string;
    adults?: string;
    children?: string;
  }>();
  const slug = String(params.slug);
  const { api, status, account } = useSession();
  const { t, locale } = useI18n();
  const today = todayInDhaka();
  const [stay, setStay] = useState(() => stayFromParams(params, today));
  const [applied, setApplied] = useState(stay);
  const page = useLoad(
    () =>
      api.get<PropertyResponse>(
        `/marketplace/properties/${encodeURIComponent(slug)}`,
        stayQuery(applied),
      ),
    [slug, applied],
  );
  const data = page.data;

  const [cart, setCart] = useState<Cart>({});
  const [choice, setChoice] = useState<PaymentChoice>("partial");
  const [method, setMethod] = useState<Method>("any");
  const [promo, setPromo] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const attemptKey = useRef<string | null>(null);

  // New prices: start the cart again from what fits.
  useEffect(() => {
    if (data?.availability) setCart(initialCart(data.availability.rooms));
    if (data && !data.payment.allowPartial) setChoice("full");
    attemptKey.current = null;
  }, [data]);

  const quote = data ? quoteCart(data, cart, applied, choice) : null;
  const pct = data ? `${Math.round(data.payment.depositBps / 100)}%` : "";

  const book = async () => {
    if (!data?.availability || !quote) return;
    if (status !== "signedIn") {
      router.push({
        pathname: "/sign-in",
        params: { next: `/property/${slug}`, ...stayParams(applied) },
      });
      return;
    }
    if (!account?.phone) {
      router.push("/account");
      return;
    }
    setBusy(true);
    setError(null);
    attemptKey.current ??= randomUUID();
    try {
      const out = await api.post<BookingCreated>(
        "/guest/bookings",
        {
          slug,
          checkIn: data.availability.checkIn,
          checkOut: data.availability.checkOut,
          rooms: quote.rooms,
          choice: quote.choice,
          method,
          returnTo: "app",
          promoCode: promo.trim() || null,
          notes: notes.trim() || null,
        },
        attemptKey.current,
      );
      const outcome = out.payment ? await openPayment(out.payment.redirectUrl) : "pending";
      router.replace({
        pathname: "/trips/[bookingId]",
        params: { bookingId: out.bookingId, payment: outcome },
      });
    } catch (err) {
      attemptKey.current = null;
      setError(err instanceof ApiError ? err.message : t("book.failed"));
    } finally {
      setBusy(false);
    }
  };

  if (!data) {
    return (
      <Screen title="" left={<BackButton />} offline={page.offline}>
        {page.error && !page.offline ? <Banner tone="danger">{page.error}</Banner> : <Loading />}
        {page.error ? (
          <Button
            variant="secondary"
            label={t("common.retry")}
            onPress={() => void page.reload()}
          />
        ) : null}
      </Screen>
    );
  }

  const p = data.property;
  const place = [p.area, p.city].filter(Boolean).join(", ");
  const photos = [data.content.heroImageUrl, ...data.content.gallery].filter((u): u is string =>
    Boolean(u),
  );
  const offers = data.availability?.rooms ?? [];
  const nights = data.availability?.nights ?? 0;

  return (
    <Screen
      title={p.name}
      subtitle={place || null}
      left={<BackButton />}
      refreshing={page.loading}
      onRefresh={() => void page.reload()}
      offline={page.offline}
    >
      {photos.length ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8 }}
        >
          {photos.map((u) => (
            <Image key={u} source={{ uri: u }} style={styles.photo} />
          ))}
        </ScrollView>
      ) : null}
      {data.content.tagline[locale] || data.content.tagline.en ? (
        <Txt>{data.content.tagline[locale] || data.content.tagline.en}</Txt>
      ) : null}
      <Txt muted size={13}>
        {t("property.checkTimes", { in: p.checkInTime, out: p.checkOutTime })}
      </Txt>
      {data.content.amenities.length ? (
        <View style={styles.wrap}>
          {data.content.amenities.map((a) => (
            <Chip key={a} label={a} />
          ))}
        </View>
      ) : null}

      <Card>
        <StayForm stay={stay} onChange={setStay} today={today} />
        {JSON.stringify(stay) !== JSON.stringify(applied) ? (
          <Button variant="secondary" label={t("search.submit")} onPress={() => setApplied(stay)} />
        ) : null}
      </Card>

      {!data.bookingEnabled ? <Banner tone="warning">{t("property.paused")}</Banner> : null}

      <SectionLabel>{t("property.rooms")}</SectionLabel>
      {offers.length === 0 ? <Txt muted>{t("property.pickDates")}</Txt> : null}
      {offers.map((r) => (
        <Card key={r.id} style={!r.available ? { opacity: 0.6 } : undefined}>
          <View style={{ flexDirection: "row", gap: 8, alignItems: "flex-start" }}>
            <View style={{ flex: 1 }}>
              <Txt weight="bold">{r.name}</Txt>
              <Txt muted size={13}>
                {t("property.guestsUpTo", { adults: r.maxAdults })}
                {r.bedType ? ` · ${r.bedType}` : ""}
              </Txt>
            </View>
            {r.available ? (
              <Chip tone="primary" label={t("property.left", { count: r.free })} />
            ) : (
              <Chip tone="neutral" label={t("property.unavailable")} />
            )}
          </View>
          {r.available ? (
            <>
              <Txt weight="medium">
                {t("property.perStay", { price: taka(r.subtotal, locale), nights })}
              </Txt>
              <Stepper
                label={t("trips.rooms")}
                value={cart[r.id] ?? 0}
                min={0}
                max={r.free}
                onChange={(n) => setCart((c) => setCount(c, r, n))}
                testID={`rooms-${r.id}`}
              />
            </>
          ) : null}
        </Card>
      ))}

      {data.availability && data.bookingEnabled ? (
        <Card>
          <Txt weight="bold" size={17}>
            {t("book.title")}
          </Txt>
          <Txt muted size={13}>
            {t("book.party", { adults: applied.adults, children: applied.children })}
          </Txt>
          {quote ? (
            <>
              <View style={styles.line}>
                <Txt style={{ flex: 1 }}>{t("book.total")}</Txt>
                <Txt weight="bold">{taka(quote.total, locale)}</Txt>
              </View>
              <Segmented<PaymentChoice>
                value={quote.choice}
                onChange={setChoice}
                items={[
                  ...(data.payment.allowPartial
                    ? [{ key: "partial" as const, label: t("book.payPartial", { pct }) }]
                    : []),
                  { key: "full" as const, label: t("book.payFull") },
                ]}
              />
              <View style={styles.line}>
                <Txt style={{ flex: 1 }}>{t("book.dueNow")}</Txt>
                <Txt weight="bold" style={{ color: colors.primary }}>
                  {taka(quote.dueNow, locale)}
                </Txt>
              </View>
              {quote.total > quote.dueNow ? (
                <View style={styles.line}>
                  <Txt muted style={{ flex: 1 }}>
                    {t("book.atProperty")}
                  </Txt>
                  <Txt muted>{taka(quote.total - quote.dueNow, locale)}</Txt>
                </View>
              ) : null}
              <SectionLabel>{t("book.method")}</SectionLabel>
              <View style={styles.wrap}>
                {(["any", "bkash", "nagad", "card"] as const).map((m) => (
                  <Button
                    key={m}
                    variant={m === method ? "primary" : "secondary"}
                    label={t(`book.method.${m}`)}
                    onPress={() => setMethod(m)}
                  />
                ))}
              </View>
              <Field
                label={t("book.promo")}
                value={promo}
                onChangeText={setPromo}
                autoCapitalize="characters"
              />
              <Field label={t("book.notes")} value={notes} onChangeText={setNotes} multiline />
              {error ? <Banner tone="danger">{error}</Banner> : null}
              {status === "signedIn" && !account?.phone ? (
                <Banner tone="warning">{t("account.phoneNeeded")}</Banner>
              ) : null}
              <Button
                big
                loading={busy}
                label={
                  status === "signedIn"
                    ? t("book.submit", { amount: taka(quote.dueNow, locale) })
                    : t("book.signIn")
                }
                onPress={() => void book()}
              />
              <Txt muted size={12}>
                {t("book.hold")}
              </Txt>
            </>
          ) : (
            <Txt muted>{t("book.tooFew")}</Txt>
          )}
        </Card>
      ) : null}

      {data.reviews.items.length ? (
        <>
          <SectionLabel>
            {t("property.reviews")}
            {data.reviews.summary?.average ? ` · ★ ${data.reviews.summary.average.toFixed(1)}` : ""}
          </SectionLabel>
          {data.reviews.items.map((r) => (
            <Card key={r.id}>
              <Txt weight="bold">
                {"★".repeat(r.rating)} {r.author}
              </Txt>
              {r.comment ? <Txt>{r.comment}</Txt> : null}
              {r.reply ? (
                <View style={styles.reply}>
                  <Txt size={12} weight="medium" muted>
                    {t("property.reply")}
                  </Txt>
                  <Txt size={14}>{r.reply}</Txt>
                </View>
              ) : null}
            </Card>
          ))}
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  photo: { width: 260, height: 170, borderRadius: 12, backgroundColor: colors.muted },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  line: { flexDirection: "row", alignItems: "center", gap: 8 },
  reply: { backgroundColor: colors.muted, borderRadius: 10, padding: 10, gap: 2 },
});
