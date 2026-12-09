import { useState } from "react";
import { View } from "react-native";
import {
  Banner,
  Button,
  Card,
  Chip,
  Empty,
  Field,
  ListRow,
  Loading,
  RowWrap,
  Screen,
  SectionLabel,
  Tabs,
  Txt,
} from "../../../components/ui";
import { useToast } from "../../../components/toast";
import { shortDate } from "../../../lib/format";
import { useApi, useSubmit } from "../../../lib/hooks";
import { useI18n, type MessageKey } from "../../../lib/i18n";
import { currentFix } from "../../../lib/location";
import { useSession } from "../../../lib/session";
import type {
  AttendanceDay,
  Correction,
  LeaveRequest,
  SelfCheckSettings,
} from "../../../lib/types";

type Tab = "approvals" | "today" | "rules";

/** Managers on the floor: approve requests, see who is in, set check-in rules. */
export default function Manager() {
  const { t } = useI18n();
  const { property, can } = useSession();
  const [tab, setTab] = useState<Tab>(can("staff:approve") ? "approvals" : "today");
  return (
    <Screen title={t("mgr.title")} subtitle={property?.name}>
      <Tabs<Tab>
        value={tab}
        onChange={setTab}
        items={[
          ...(can("staff:approve")
            ? [{ key: "approvals" as const, label: t("mgr.approvals") }]
            : []),
          { key: "today", label: t("mgr.today") },
          ...(can("staff:approve") ? [{ key: "rules" as const, label: t("mgr.settings") }] : []),
        ]}
      />
      {tab === "approvals" ? <Approvals /> : tab === "today" ? <Today /> : <Rules />}
    </Screen>
  );
}

function Approvals() {
  const { t, locale } = useI18n();
  const { property } = useSession();
  const { run, busy } = useSubmit();
  const base = property ? `/properties/${property.id}/staff` : null;
  const corrections = useApi<Correction[]>(base ? `${base}/attendance/corrections` : null, {
    status: "pending",
  });
  // Leave is Full HR only; on Easy HR this answers 409 and the section stays empty.
  const leave = useApi<{ requests: LeaveRequest[] }>(base ? `${base}/leave` : null, {
    status: "pending",
  });
  const leaveList = leave.data?.requests.filter((r) => r.status === "pending") ?? [];
  const decide = async (
    path: string,
    approve: boolean,
    label: string,
    extra: Record<string, unknown> = {},
  ) => {
    const r = await run({ method: "POST", path, body: { approve, ...extra }, label });
    if (r.state === "sent") {
      void corrections.reload();
      void leave.reload();
    }
  };
  const state = (s: string) => t(`att.state.${s}` as MessageKey);

  if (!corrections.data && corrections.loading) return <Loading />;
  if (corrections.error && !corrections.data)
    return <Banner tone="danger">{corrections.error}</Banner>;
  const none = (corrections.data?.length ?? 0) === 0 && leaveList.length === 0;
  return (
    <View style={{ gap: 12 }}>
      {none ? <Empty text={t("mgr.noApprovals")} /> : null}
      {(corrections.data ?? []).map((c) => (
        <Card key={c.id}>
          <RowWrap>
            <Chip tone="accent" label={t("mgr.correction")} />
            <Txt muted size={13}>
              {shortDate(c.date, locale)}
            </Txt>
          </RowWrap>
          <Txt weight="bold">{c.staff.name}</Txt>
          <Txt>
            {t("mgr.change", {
              before: c.before ? `${state(c.before.status)} ${c.before.checkIn ?? ""}`.trim() : "—",
              after:
                `${state(c.requested.status)} ${[c.requested.checkIn, c.requested.checkOut].filter(Boolean).join("–")}`.trim(),
            })}
          </Txt>
          <Txt muted size={13}>
            “{c.reason}” · {t("mgr.requestedBy", { name: c.requestedBy.name })}
          </Txt>
          <RowWrap>
            <Button
              variant="secondary"
              label={t("mgr.reject")}
              loading={busy}
              onPress={() =>
                decide(
                  `${base}/attendance/corrections/${c.id}/decide`,
                  false,
                  `${t("mgr.reject")}: ${c.staff.name}`,
                )
              }
            />
            <Button
              label={t("mgr.approve")}
              loading={busy}
              onPress={() =>
                decide(
                  `${base}/attendance/corrections/${c.id}/decide`,
                  true,
                  `${t("mgr.approve")}: ${c.staff.name}`,
                )
              }
            />
          </RowWrap>
        </Card>
      ))}
      {leaveList.map((l) => (
        <Card key={l.id}>
          <RowWrap>
            <Chip tone="info" label={t("mgr.leave")} />
            <Txt muted size={13}>
              {locale === "bn" && l.leaveType.nameBn ? l.leaveType.nameBn : l.leaveType.name} ·{" "}
              {t("mgr.days", { n: l.days })}
            </Txt>
          </RowWrap>
          <Txt weight="bold">{l.staff.name}</Txt>
          <Txt>
            {t("mgr.fromTo", {
              from: shortDate(l.startDate, locale),
              to: shortDate(l.endDate, locale),
            })}
          </Txt>
          {l.reason ? (
            <Txt muted size={13}>
              “{l.reason}”
            </Txt>
          ) : null}
          <RowWrap>
            <Button
              variant="secondary"
              label={t("mgr.reject")}
              loading={busy}
              onPress={() =>
                decide(
                  `${base}/leave/${l.id}/decide`,
                  false,
                  `${t("mgr.reject")}: ${l.staff.name}`,
                  { expectedVersion: l.version },
                )
              }
            />
            <Button
              label={t("mgr.approve")}
              loading={busy}
              onPress={() =>
                decide(
                  `${base}/leave/${l.id}/decide`,
                  true,
                  `${t("mgr.approve")}: ${l.staff.name}`,
                  { expectedVersion: l.version },
                )
              }
            />
          </RowWrap>
        </Card>
      ))}
    </View>
  );
}

function Today() {
  const { t } = useI18n();
  const { property, can } = useSession();
  const { run, busy } = useSubmit();
  const base = property ? `/properties/${property.id}/staff` : null;
  const day = useApi<AttendanceDay>(base ? `${base}/attendance` : null);
  if (!day.data) return day.error ? <Banner tone="danger">{day.error}</Banner> : <Loading />;
  const d = day.data;
  const mark = async (staffId: string, name: string, status: "present" | "absent" | "half_day") => {
    const r = await run({
      method: "POST",
      path: `${base}/attendance/mark`,
      body: { date: d.date, entries: [{ staffId, status }] },
      label: `${t("mgr.mark")}: ${name}`,
    });
    if (r.state === "sent") void day.reload();
  };
  return (
    <View style={{ gap: 12 }}>
      <Txt muted>
        {t("mgr.summary", {
          present: d.summary.present,
          absent: d.summary.absent,
          notMarked: d.summary.notMarked,
        })}
      </Txt>
      <Card style={{ paddingVertical: 4 }}>
        {d.rows.map((r, i) => (
          <View key={r.staff.id}>
            <ListRow
              last={i === d.rows.length - 1 && !(r.state === "not_marked" && can("staff:write"))}
              title={r.staff.name}
              subtitle={
                [r.staff.designation, [r.checkIn, r.checkOut].filter(Boolean).join("–")]
                  .filter(Boolean)
                  .join(" · ") || undefined
              }
              right={
                <View style={{ alignItems: "flex-end", gap: 4 }}>
                  <Chip
                    tone={
                      r.state === "present"
                        ? "success"
                        : r.state === "absent"
                          ? "danger"
                          : "neutral"
                    }
                    label={t(`att.state.${r.state}`)}
                  />
                  {r.remarks.some((m) => m.kind === "outside_fence") ? (
                    <Chip tone="danger" label={t("att.remark.outside_fence")} />
                  ) : null}
                </View>
              }
            />
            {r.state === "not_marked" && can("staff:write") ? (
              <RowWrap>
                <Button
                  variant="secondary"
                  label={t("mgr.markPresent")}
                  loading={busy}
                  onPress={() => mark(r.staff.id, r.staff.name, "present")}
                />
                <Button
                  variant="secondary"
                  label={t("mgr.markHalf")}
                  loading={busy}
                  onPress={() => mark(r.staff.id, r.staff.name, "half_day")}
                />
                <Button
                  variant="secondary"
                  label={t("mgr.markAbsent")}
                  loading={busy}
                  onPress={() => mark(r.staff.id, r.staff.name, "absent")}
                />
              </RowWrap>
            ) : null}
          </View>
        ))}
      </Card>
    </View>
  );
}

function Rules() {
  const { t } = useI18n();
  const { property, api } = useSession();
  const toast = useToast();
  const path = property ? `/properties/${property.id}/staff/self-check-in` : null;
  const rules = useApi<SelfCheckSettings>(path);
  const [radius, setRadius] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  if (!rules.data) return rules.error ? <Banner tone="danger">{rules.error}</Banner> : <Loading />;
  const r = rules.data;

  // Settings change online only: a manager should see the result, not a queue.
  const save = async (body: Record<string, unknown>) => {
    if (!path) return;
    setSaving(true);
    try {
      await api.request("PUT", path, { body, idempotencyKey: `rules-${Date.now()}` });
      await rules.reload();
    } catch (err) {
      toast.show(err instanceof Error ? err.message : t("common.error"), "danger");
    } finally {
      setSaving(false);
    }
  };
  const useHere = async () => {
    const fix = await currentFix();
    if (!fix.ok) {
      toast.show(t("att.locationDenied"), "danger");
      return;
    }
    await save({ fence: { lat: fix.fix.lat, lng: fix.fix.lng } });
  };

  return (
    <View style={{ gap: 12 }}>
      <Card>
        <ListRow
          title={t("mgr.selfOn")}
          right={
            <Toggle
              on={r.selfCheckIn}
              onPress={() => save({ selfCheckIn: !r.selfCheckIn })}
              disabled={saving}
            />
          }
        />
        <ListRow
          last
          title={t("mgr.requireLocation")}
          right={
            <Toggle
              on={r.requireLocation}
              onPress={() => save({ requireLocation: !r.requireLocation })}
              disabled={saving}
            />
          }
        />
      </Card>
      <SectionLabel>{t("mgr.fence")}</SectionLabel>
      <Card>
        <Txt>{r.fence ? t("mgr.fenceSet", { radius: r.radiusM }) : t("mgr.fenceNone")}</Txt>
        {r.fence ? (
          <Txt muted size={13}>
            {r.fence.lat.toFixed(5)}, {r.fence.lng.toFixed(5)}
          </Txt>
        ) : null}
        <RowWrap>
          <Button label={t("mgr.useHere")} onPress={useHere} loading={saving} />
          {r.fence ? (
            <Button
              variant="secondary"
              label={t("mgr.clearFence")}
              onPress={() => save({ fence: null })}
            />
          ) : null}
        </RowWrap>
        <Field
          label={t("mgr.radius")}
          keyboardType="number-pad"
          value={radius ?? String(r.radiusM)}
          onChangeText={setRadius}
          onEndEditing={() => {
            const n = Number(radius);
            if (radius !== null && Number.isInteger(n) && n >= 25 && n <= 5000 && n !== r.radiusM)
              void save({ radiusM: n });
          }}
        />
        <Txt weight="medium">{t("mgr.outside")}</Txt>
        <RowWrap>
          {(["flag", "refuse"] as const).map((rule) => (
            <Button
              key={rule}
              variant={r.outsideFence === rule ? "primary" : "secondary"}
              label={t(`mgr.outside.${rule}`)}
              onPress={() => save({ outsideFence: rule })}
            />
          ))}
        </RowWrap>
      </Card>
    </View>
  );
}

function Toggle({
  on,
  onPress,
  disabled,
}: {
  on: boolean;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Button
      variant={on ? "primary" : "secondary"}
      label={on ? "✓" : "—"}
      onPress={onPress}
      disabled={disabled}
      style={{ minWidth: 56 }}
    />
  );
}
