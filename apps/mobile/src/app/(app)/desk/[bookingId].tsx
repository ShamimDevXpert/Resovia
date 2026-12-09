import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Linking, View } from "react-native";
import { BackButton } from "../../../components/back";
import {
  Banner,
  Button,
  Card,
  Chip,
  Field,
  Loading,
  RowWrap,
  Screen,
  SectionLabel,
  Txt,
} from "../../../components/ui";
import { shortDate, taka } from "../../../lib/format";
import { useApi, useSubmit } from "../../../lib/hooks";
import { useI18n } from "../../../lib/i18n";
import { useSession } from "../../../lib/session";
import { useToast } from "../../../components/toast";
import type { BookingDetail } from "../../../lib/types";
import { BOOKING_TONE } from "../../../components/tones";

const ID_KINDS = ["nid", "passport", "visa", "driving_licence", "other"] as const;

/**
 * A booking at the desk: who, which rooms, what is owed. Check-in takes the
 * guest's ID (the rules, fees and room checks are the server's, as on the web);
 * check-out works when the folio is settled.
 */
export default function BookingScreen() {
  const { bookingId } = useLocalSearchParams<{ bookingId: string }>();
  const { t, locale } = useI18n();
  const { property, can } = useSession();
  const toast = useToast();
  const { run, busy } = useSubmit();
  const path = property ? `/properties/${property.id}/bookings/${bookingId}` : null;
  const booking = useApi<BookingDetail>(path);
  const [checkingIn, setCheckingIn] = useState(false);
  const [idKind, setIdKind] = useState<(typeof ID_KINDS)[number]>("nid");
  const [idNumber, setIdNumber] = useState("");

  if (!booking.data) {
    return (
      <Screen title={t("desk.title")} right={<BackButton />}>
        {booking.error ? <Banner tone="danger">{booking.error}</Banner> : <Loading />}
      </Screen>
    );
  }
  const b = booking.data;
  const canWrite = can("bookings:write");
  const arriving = (b.status === "confirmed" || b.status === "tentative") && b.checkIn <= b.today;
  const leaving = b.status === "checked_in";

  const checkIn = async () => {
    const r = await run({
      method: "POST",
      path: `${path}/check-in`,
      body: { expectedVersion: b.version, idDocument: { kind: idKind, number: idNumber.trim() } },
      label: `${b.code}: ${t("desk.checkIn")}`,
    });
    if (r.state === "sent") {
      toast.show(t("desk.checkedIn"), "success");
      setCheckingIn(false);
      void booking.reload();
    }
  };
  const checkOut = async () => {
    const r = await run({
      method: "POST",
      path: `${path}/check-out`,
      body: { expectedVersion: b.version },
      label: `${b.code}: ${t("desk.checkOut")}`,
    });
    if (r.state === "sent") {
      toast.show(t("desk.checkedOut"), "success");
      void booking.reload();
    }
  };

  return (
    <Screen
      title={b.guest.fullName}
      subtitle={b.code}
      right={<BackButton />}
      refreshing={booking.loading}
      onRefresh={booking.reload}
      savedAt={booking.savedAt}
    >
      <Card>
        <RowWrap>
          <Chip tone={BOOKING_TONE[b.status]} label={t(`desk.status.${b.status}`)} />
          {b.guest.isVip ? <Chip tone="accent" label="VIP" /> : null}
        </RowWrap>
        <Txt>
          {shortDate(b.checkIn, locale)} → {shortDate(b.checkOut, locale)} ·{" "}
          {t("desk.adults", { n: b.adults })}
        </Txt>
        {b.rooms.map((r) => (
          <Txt key={r.lineId} muted>
            {r.roomNumber ? t("hk.room", { number: r.roomNumber }) : t("desk.noRoom")} ·{" "}
            {r.roomTypeName} · {t("desk.nights", { n: r.nights })}
          </Txt>
        ))}
        {b.notes ? <Txt>{b.notes}</Txt> : null}
        {b.guest.phone ? (
          <Button
            variant="secondary"
            label={`${t("desk.call")} ${b.guest.phone}`}
            onPress={() => void Linking.openURL(`tel:${b.guest.phone}`)}
          />
        ) : null}
      </Card>
      <Card>
        <Row label={t("desk.total")} value={taka(b.totals.total, locale)} />
        <Row label={t("desk.paid")} value={taka(b.totals.paid, locale)} />
        <Row bold label={t("desk.balanceLabel")} value={taka(b.totals.balance, locale)} />
      </Card>

      {canWrite && arriving && !checkingIn ? (
        <Button big label={t("desk.checkIn")} onPress={() => setCheckingIn(true)} />
      ) : null}
      {canWrite && arriving && checkingIn ? (
        <Card>
          <SectionLabel>{t("desk.idKind")}</SectionLabel>
          <RowWrap>
            {ID_KINDS.map((k) => (
              <Button
                key={k}
                variant={k === idKind ? "primary" : "secondary"}
                label={t(`desk.id.${k}`)}
                onPress={() => setIdKind(k)}
              />
            ))}
          </RowWrap>
          <Field
            label={t("desk.idNumber")}
            value={idNumber}
            onChangeText={setIdNumber}
            autoCapitalize="characters"
          />
          <Txt muted size={13}>
            {t("desk.checkInNeedsWeb")}
          </Txt>
          <RowWrap>
            <Button
              variant="secondary"
              label={t("common.cancel")}
              onPress={() => setCheckingIn(false)}
            />
            <Button
              label={t("desk.checkIn")}
              onPress={checkIn}
              loading={busy}
              disabled={idNumber.trim().length < 4}
            />
          </RowWrap>
        </Card>
      ) : null}
      {canWrite && leaving ? (
        <Button
          big
          variant="secondary"
          label={t("desk.checkOut")}
          onPress={checkOut}
          loading={busy}
        />
      ) : null}
    </Screen>
  );
}

function Row({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
      <Txt muted={!bold} weight={bold ? "bold" : "regular"}>
        {label}
      </Txt>
      <Txt weight={bold ? "bold" : "regular"}>{value}</Txt>
    </View>
  );
}
