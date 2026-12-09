import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Linking, View } from "react-native";
import { BackButton } from "../../components/back";
import { TripChip } from "../../components/trip-bits";
import {
  Banner,
  Button,
  Card,
  ListRow,
  Loading,
  Screen,
  SectionLabel,
  Txt,
} from "../../components/ui";
import { ApiError } from "../../lib/api";
import { dateTime, shortDate, taka } from "../../lib/format";
import { minutesLeft, type PaymentOutcome } from "../../lib/guest";
import { useLoad } from "../../lib/hooks";
import { useI18n } from "../../lib/i18n";
import { openPayment } from "../../lib/pay";
import { useSession } from "../../lib/session";
import type { TripDetail } from "../../lib/types";

const OUTCOME_TONE = {
  succeeded: "success",
  failed: "danger",
  cancelled: "warning",
  pending: "info",
} as const;

/** One booking: state, money, rooms, pay again, call or chat with the property, review. */
export default function TripScreen() {
  const params = useLocalSearchParams<{ bookingId: string; payment?: string }>();
  const bookingId = String(params.bookingId);
  const { api, status } = useSession();
  const { t, locale } = useI18n();
  const [outcome, setOutcome] = useState<PaymentOutcome | null>(() => {
    const p = params.payment;
    return p === "succeeded" || p === "failed" || p === "cancelled" || p === "pending" ? p : null;
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trip = useLoad(
    () => api.get<TripDetail>(`/guest/bookings/${bookingId}`),
    [bookingId, status, outcome],
  );
  const d = trip.data;

  const payAgain = async () => {
    setBusy(true);
    setError(null);
    try {
      const started = await api.post<{ redirectUrl: string }>(`/guest/bookings/${bookingId}/pay`, {
        method: "any",
        returnTo: "app",
      });
      setOutcome(await openPayment(started.redirectUrl));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("common.error"));
    } finally {
      setBusy(false);
    }
  };

  if (!d) {
    return (
      <Screen title="" left={<BackButton />} offline={trip.offline}>
        {trip.error && !trip.offline ? <Banner tone="danger">{trip.error}</Banner> : <Loading />}
      </Screen>
    );
  }

  // A "succeeded" return can arrive before the IPN; the state shown is the server's.
  const shownOutcome =
    outcome === "succeeded" && d.state === "awaiting_payment" ? "pending" : outcome;

  return (
    <Screen
      title={d.property.name}
      subtitle={t("trips.code", { code: d.code })}
      left={<BackButton />}
      right={<TripChip state={d.state} />}
      refreshing={trip.loading}
      onRefresh={() => void trip.reload()}
      offline={trip.offline}
    >
      {shownOutcome ? (
        <Banner tone={OUTCOME_TONE[shownOutcome]}>{t(`pay.${shownOutcome}`)}</Banner>
      ) : null}
      {error ? <Banner tone="danger">{error}</Banner> : null}

      <Card>
        <Txt weight="bold">
          {t("trips.dates", {
            from: shortDate(d.checkIn, locale),
            to: shortDate(d.checkOut, locale),
          })}
        </Txt>
        <Txt muted size={13}>
          {t("property.checkTimes", { in: d.property.checkInTime, out: d.property.checkOutTime })}
        </Txt>
        {d.rooms.map((r, i) => (
          <Txt key={`${r.name}-${i}`} size={14}>
            {r.name} · {t("book.party", { adults: r.adults, children: r.children })}
          </Txt>
        ))}
      </Card>

      <Card>
        <ListRow
          title={t("trips.total")}
          right={<Txt weight="bold">{taka(d.stayTotal, locale)}</Txt>}
        />
        <ListRow title={t("trips.paid")} right={<Txt>{taka(d.paid, locale)}</Txt>} />
        <ListRow last title={t("trips.balance")} right={<Txt>{taka(d.balance, locale)}</Txt>} />
        {d.payable ? (
          <>
            <Txt muted size={13}>
              {t("pay.holdLeft", { minutes: minutesLeft(d.holdExpiresAt) })}
            </Txt>
            <Button
              big
              loading={busy}
              label={t("pay.again", { amount: taka(d.dueNow, locale) })}
              onPress={() => void payAgain()}
            />
          </>
        ) : null}
      </Card>

      {d.payments.length ? (
        <>
          <SectionLabel>{t("trips.payments")}</SectionLabel>
          <Card>
            {d.payments.map((p, i) => (
              <ListRow
                key={p.tranId}
                last={i === d.payments.length - 1}
                title={taka(p.amount, locale)}
                subtitle={`${dateTime(p.createdAt, locale)} · ${p.status}`}
              />
            ))}
          </Card>
        </>
      ) : null}

      <SectionLabel>{t("trips.contact")}</SectionLabel>
      <View style={{ gap: 8 }}>
        {d.chatOpen ? (
          <Button
            label={t("trips.chat")}
            onPress={() =>
              router.push({ pathname: "/chat/[token]", params: { token: d.stayToken } })
            }
          />
        ) : d.state !== "awaiting_payment" && d.state !== "expired" ? (
          <Txt muted size={13}>
            {t("trips.chatClosed")}
          </Txt>
        ) : null}
        {d.property.phone ? (
          <Button
            variant="secondary"
            label={t("trips.call", { phone: d.property.phone })}
            onPress={() => void Linking.openURL(`tel:${d.property.phone}`)}
          />
        ) : null}
        {d.reviewed ? (
          <Txt muted size={13}>
            {t("trips.reviewed")}
          </Txt>
        ) : d.reviewToken ? (
          <Button
            variant="accent"
            label={t("trips.review")}
            onPress={() =>
              router.push({ pathname: "/review/[token]", params: { token: d.reviewToken! } })
            }
          />
        ) : d.state === "confirmed" ? (
          <Txt muted size={13}>
            {t("trips.reviewLater")}
          </Txt>
        ) : null}
      </View>
    </Screen>
  );
}
