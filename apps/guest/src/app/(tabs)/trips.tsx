import { router, useFocusEffect } from "expo-router";
import { useCallback } from "react";
import { View } from "react-native";
import { TripChip } from "../../components/trip-bits";
import { Banner, Button, Card, Empty, Loading, Screen, Txt } from "../../components/ui";
import { shortDate, taka } from "../../lib/format";
import { useLoad } from "../../lib/hooks";
import { useI18n } from "../../lib/i18n";
import { useSession } from "../../lib/session";
import type { Trip } from "../../lib/types";

/** Every marketplace booking of this account, across all properties. */
export default function Trips() {
  const { api, status } = useSession();
  const { t, locale } = useI18n();
  const list = useLoad(
    async () =>
      status === "signedIn" ? (await api.get<{ items: Trip[] }>("/guest/bookings")).items : [],
    [status],
  );
  useFocusEffect(
    useCallback(() => {
      if (status === "signedIn") void list.reload();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [status]),
  );

  if (status !== "signedIn") {
    return (
      <Screen title={t("trips.title")}>
        <Empty text={t("trips.signIn")} />
        <Button label={t("auth.signIn")} onPress={() => router.push("/sign-in")} />
      </Screen>
    );
  }

  return (
    <Screen
      title={t("trips.title")}
      refreshing={list.loading && Boolean(list.data)}
      onRefresh={() => void list.reload()}
      offline={list.offline}
    >
      {list.error && !list.offline ? <Banner tone="danger">{list.error}</Banner> : null}
      {!list.data && list.loading ? <Loading /> : null}
      {list.data?.length === 0 ? (
        <>
          <Empty text={t("trips.empty")} />
          <Button variant="secondary" label={t("tabs.explore")} onPress={() => router.push("/")} />
        </>
      ) : null}
      {list.data?.map((trip) => (
        <Card key={trip.bookingId}>
          <View style={{ flexDirection: "row", gap: 8, alignItems: "flex-start" }}>
            <View style={{ flex: 1 }}>
              <Txt weight="bold">{trip.property.name}</Txt>
              <Txt muted size={13}>
                {t("trips.dates", {
                  from: shortDate(trip.checkIn, locale),
                  to: shortDate(trip.checkOut, locale),
                })}
              </Txt>
            </View>
            <TripChip state={trip.state} />
          </View>
          <Txt size={13} muted>
            {t("trips.code", { code: trip.code })} · {t("trips.total")}{" "}
            {taka(trip.stayTotal, locale)}
          </Txt>
          <Button
            variant={trip.payable ? "primary" : "secondary"}
            label={
              trip.payable
                ? t("pay.again", { amount: taka(trip.dueNow, locale) })
                : t("trips.title")
            }
            onPress={() =>
              router.push({ pathname: "/trips/[bookingId]", params: { bookingId: trip.bookingId } })
            }
          />
        </Card>
      ))}
    </Screen>
  );
}
