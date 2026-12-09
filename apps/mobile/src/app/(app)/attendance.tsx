import { useEffect, useState } from "react";
import { View } from "react-native";
import {
  Banner,
  Button,
  Card,
  Chip,
  ListRow,
  Loading,
  RowWrap,
  Screen,
  SectionLabel,
  Txt,
} from "../../components/ui";
import { clockIn, shortDate } from "../../lib/format";
import { useApi, useSubmit } from "../../lib/hooks";
import { useI18n, type MessageKey } from "../../lib/i18n";
import { currentFix } from "../../lib/location";
import type { QueuedWrite } from "../../lib/queue/core";
import { useSession } from "../../lib/session";
import type { Tone } from "../../lib/theme";
import type { DayState, MyAttendance, SelfCheckResult } from "../../lib/types";

const STATE_TONE: Record<DayState, Tone> = {
  present: "success",
  half_day: "warning",
  absent: "danger",
  leave: "info",
  off: "neutral",
  not_marked: "neutral",
};

/**
 * Check in and out with the phone's location. Offline, the press is stored
 * with its own time and sent later (the server accepts it for 24 hours), so
 * a dead zone at the staff entrance never costs anyone a day.
 */
export default function Attendance() {
  const { t, locale } = useI18n();
  const { property, online, queue } = useSession();
  const { run, busy } = useSubmit();
  const base = property ? `/properties/${property.id}/staff/me` : null;
  const me = useApi<MyAttendance>(base);
  const [locating, setLocating] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [last, setLast] = useState<SelfCheckResult | null>(null);
  const [pending, setPending] = useState<QueuedWrite[]>([]);

  useEffect(() => {
    const load = () =>
      void queue.list().then((l) => setPending(l.filter((w) => w.scope === "attendance")));
    load();
    return queue.subscribe(load);
  }, [queue]);

  const tz = me.data?.timeZone ?? property?.timezone ?? "Asia/Dhaka";
  const d = me.data;
  const pendingAction = pending.at(-1)?.path.endsWith("check-in")
    ? "in"
    : pending.length
      ? "out"
      : null;
  // What to offer next: after a queued check-in, check-out (and the reverse).
  const checkedIn = pendingAction ? pendingAction === "in" : Boolean(d?.open);

  const press = async (action: "in" | "out") => {
    if (!base || !d) return;
    setProblem(null);
    setLast(null);
    const at = new Date().toISOString();
    setLocating(true);
    const fix = await currentFix();
    setLocating(false);
    if (!fix.ok && d.settings.requireLocation) {
      setProblem(t("att.locationDenied"));
      return;
    }
    const r = await run({
      method: "POST",
      path: `${base}/check-${action}`,
      body: { at, location: fix.ok ? fix.fix : null, queued: !online },
      label: `${action === "in" ? t("att.checkIn") : t("att.checkOut")} ${clockIn(at, tz)}`,
      scope: "attendance",
    });
    if (r.state === "sent") {
      setLast(r.data as SelfCheckResult);
      void me.reload();
    }
  };

  if (!d) {
    return (
      <Screen title={t("att.title")} subtitle={property?.name}>
        {me.error ? <Banner tone="danger">{me.error}</Banner> : <Loading />}
      </Screen>
    );
  }

  const blocked = !d.staff ? t("att.noProfile") : !d.settings.selfCheckIn ? t("att.off") : null;

  return (
    <Screen
      title={t("att.title")}
      subtitle={`${d.staff?.name ?? ""} · ${shortDate(d.today, locale)}`}
      refreshing={me.loading}
      onRefresh={me.reload}
      savedAt={me.savedAt}
    >
      {blocked ? <Banner tone="warning">{blocked}</Banner> : null}
      <Card>
        {d.day ? (
          <RowWrap>
            <Chip tone={STATE_TONE[d.day.state]} label={t(`att.state.${d.day.state}`)} />
            {d.day.remarks.map((r) => (
              <Chip
                key={r.kind}
                tone={
                  r.kind === "outside_fence" ? "danger" : r.kind === "late" ? "warning" : "neutral"
                }
                label={t(`att.remark.${r.kind}` as MessageKey, { minutes: r.minutes ?? 0 })}
              />
            ))}
          </RowWrap>
        ) : null}
        {d.day?.shift ? (
          <Txt muted>
            {t("att.shift", {
              name: d.day.shift.name,
              start: d.day.shift.startTime,
              end: d.day.shift.endTime,
            })}
          </Txt>
        ) : null}
        <Txt size={17} weight="medium">
          {d.day?.checkIn ? t("att.checkedInAt", { time: d.day.checkIn }) : t("att.notYet")}
        </Txt>
        {d.day?.checkOut ? <Txt>{t("att.checkedOutAt", { time: d.day.checkOut })}</Txt> : null}
        {pending.length > 0 ? (
          <Banner tone="info">
            {t("att.pendingSync")}: {pending.map((w) => w.label).join(", ")}
          </Banner>
        ) : null}
      </Card>

      {!blocked ? (
        <Button
          big
          variant={checkedIn ? "secondary" : "primary"}
          label={locating ? t("att.locating") : checkedIn ? t("att.checkOut") : t("att.checkIn")}
          onPress={() => press(checkedIn ? "out" : "in")}
          loading={busy}
          disabled={locating}
        />
      ) : null}
      {problem ? <Banner tone="danger">{problem}</Banner> : null}
      {last ? (
        <Banner tone={last.inside === false ? "warning" : "success"}>
          {last.action === "in"
            ? t("att.checkedInAt", { time: last.clock })
            : t("att.checkedOutAt", { time: last.clock })}
          {last.lateMinutes > 0 ? ` · ${t("att.late", { n: last.lateMinutes })}` : ""}
          {last.inside === false && last.distanceM !== null
            ? ` · ${t("att.outside", { m: last.distanceM })}`
            : ""}
          {last.inside === true ? ` · ${t("att.inside")}` : ""}
        </Banner>
      ) : null}

      <SectionLabel>{t("att.recent")}</SectionLabel>
      <Card style={{ paddingVertical: 4 }}>
        {d.recent.map((r, i) => (
          <ListRow
            key={r.date}
            last={i === d.recent.length - 1}
            title={shortDate(r.date, locale)}
            subtitle={[r.checkIn, r.checkOut].filter(Boolean).join(" – ") || undefined}
            right={<Chip tone={STATE_TONE[r.state]} label={t(`att.state.${r.state}`)} />}
          />
        ))}
      </Card>
      <View />
    </Screen>
  );
}
