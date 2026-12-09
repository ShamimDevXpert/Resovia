import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import {
  Banner,
  Card,
  Chip,
  Empty,
  Field,
  ListRow,
  Loading,
  RowWrap,
  Screen,
  Tabs,
  Txt,
} from "../../../components/ui";
import { nightsBetween, shortDate, taka } from "../../../lib/format";
import { useApi } from "../../../lib/hooks";
import { useI18n } from "../../../lib/i18n";
import { useSession } from "../../../lib/session";
import type { DeskDay, DeskRow, GuestHit } from "../../../lib/types";
import { BOOKING_TONE } from "../../../components/tones";

type Tab = "arrivals" | "departures" | "inHouse" | "guests";

/** The front desk's day on a phone: who arrives, who leaves, who is in, and guest lookup. */
export default function Desk() {
  const { t, locale } = useI18n();
  const { property } = useSession();
  const [tab, setTab] = useState<Tab>("arrivals");
  const [q, setQ] = useState("");
  const day = useApi<DeskDay>(property ? `/properties/${property.id}/front-desk/today` : null);
  const guests = useApi<GuestHit[]>(
    property && tab === "guests" && q.trim().length >= 2
      ? `/properties/${property.id}/guests`
      : null,
    { q: q.trim() },
  );
  const rows: DeskRow[] = tab === "guests" ? [] : (day.data?.[tab] ?? []);

  return (
    <Screen
      title={t("desk.title")}
      subtitle={[property?.name, day.data ? shortDate(day.data.date, locale) : null]
        .filter(Boolean)
        .join(" · ")}
      refreshing={day.loading}
      onRefresh={day.reload}
      savedAt={day.savedAt}
    >
      <Tabs<Tab>
        value={tab}
        onChange={setTab}
        items={[
          { key: "arrivals", label: t("desk.arrivals"), count: day.data?.arrivals.length },
          { key: "departures", label: t("desk.departures"), count: day.data?.departures.length },
          { key: "inHouse", label: t("desk.inHouse"), count: day.data?.inHouse.length },
          { key: "guests", label: t("desk.guests") },
        ]}
      />
      {day.error && !day.data ? <Banner tone="danger">{day.error}</Banner> : null}
      {tab !== "guests" && !day.data && day.loading ? <Loading /> : null}

      {tab === "guests" ? (
        <>
          <Field
            label={t("common.search")}
            placeholder={t("desk.searchGuests")}
            value={q}
            onChangeText={setQ}
            autoCorrect={false}
          />
          {guests.data && guests.data.length > 0 ? (
            <Card style={{ paddingVertical: 4 }}>
              {guests.data.map((g, i) => (
                <ListRow
                  key={g.id}
                  last={i === guests.data!.length - 1}
                  title={
                    <RowWrap>
                      <Txt weight="medium">{g.fullName}</Txt>
                      {g.isVip ? <Chip tone="accent" label="VIP" /> : null}
                    </RowWrap>
                  }
                  subtitle={[g.phone, g.email].filter(Boolean).join(" · ")}
                />
              ))}
            </Card>
          ) : null}
          {guests.data && guests.data.length === 0 ? <Empty text={t("common.empty")} /> : null}
        </>
      ) : day.data && rows.length === 0 ? (
        <Empty text={t("desk.empty")} />
      ) : rows.length > 0 ? (
        <Card style={{ paddingVertical: 4 }}>
          {rows.map((b, i) => (
            <ListRow
              key={b.id}
              last={i === rows.length - 1}
              onPress={() => router.push(`/desk/${b.id}` as never)}
              title={b.guestName}
              subtitle={
                <View style={{ gap: 4 }}>
                  <Txt muted size={13}>
                    {b.code} ·{" "}
                    {b.rooms.length
                      ? t("desk.rooms", { rooms: b.rooms.join(", ") })
                      : t("desk.noRoom")}{" "}
                    · {t("desk.nights", { n: nightsBetween(b.checkIn, b.checkOut) })}
                  </Txt>
                  <RowWrap>
                    <Chip tone={BOOKING_TONE[b.status]} label={t(`desk.status.${b.status}`)} />
                    {b.balance > 0 ? (
                      <Chip
                        tone="warning"
                        label={t("desk.balance", { amount: taka(b.balance, locale) })}
                      />
                    ) : (
                      <Chip tone="success" label={t("desk.paid")} />
                    )}
                  </RowWrap>
                </View>
              }
            />
          ))}
        </Card>
      ) : null}
    </Screen>
  );
}
