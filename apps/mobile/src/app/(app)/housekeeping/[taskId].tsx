import { useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { BackButton } from "../../../components/back";
import { HK_TONE } from "../../../components/tones";
import {
  Banner,
  Button,
  Card,
  Chip,
  Field,
  Gap,
  Loading,
  RowWrap,
  Screen,
  SectionLabel,
  Txt,
} from "../../../components/ui";
import { clockIn } from "../../../lib/format";
import { useApi, useSubmit } from "../../../lib/hooks";
import { useT } from "../../../lib/i18n";
import { useSession } from "../../../lib/session";
import { colors } from "../../../lib/theme";
import type { HkStatus, HkTaskDetail } from "../../../lib/types";

/**
 * One room: take it, start, tick the checklist, finish; a supervisor passes
 * or sends it back. Every step goes through the offline queue, so a
 * housekeeper in a basement corridor can keep working; the screen shows the
 * result at once and the server catches up.
 */
export default function TaskScreen() {
  const { taskId } = useLocalSearchParams<{ taskId: string }>();
  const t = useT();
  const { property, me, can } = useSession();
  const { run, busy } = useSubmit();
  const base = property ? `/properties/${property.id}/housekeeping/tasks/${taskId}` : null;
  const task = useApi<HkTaskDetail>(base);
  const [status, setStatus] = useState<HkStatus | null>(null);
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  const [mineNow, setMineNow] = useState(false);
  const [note, setNote] = useState("");
  const [failing, setFailing] = useState(false);

  // Server data wins once it arrives (after sync, or a reload).
  useEffect(() => {
    setStatus(null);
    setTicks({});
    setMineNow(false);
  }, [task.data]);

  if (!task.data) {
    return (
      <Screen title={t("hk.title")} right={<BackButton />}>
        {task.error ? <Banner tone="danger">{task.error}</Banner> : <Loading />}
      </Screen>
    );
  }

  const d = task.data;
  const tz = property?.timezone ?? "Asia/Dhaka";
  const s: HkStatus = status ?? d.status;
  const isMine = mineNow || d.assignee?.id === me?.user.id;
  const items = d.items.map((i) => ({ ...i, done: ticks[i.id] ?? i.done }));
  const remaining = items.filter((i) => !i.done).length;
  const scope = `hk:${d.id}`;
  const label = (what: string) => `${t("hk.room", { number: d.roomNumber })}: ${what}`;

  const act = async (action: "start" | "finish", next: HkStatus) => {
    const r = await run({
      method: "POST",
      path: `${base}/${action}`,
      body: {},
      label: label(action === "start" ? t("hk.start") : t("hk.finish")),
      scope,
    });
    if (r.state !== "failed") setStatus(next);
    if (r.state === "sent") void task.reload();
  };

  const take = async () => {
    const r = await run({
      method: "POST",
      path: `${base}/assign`,
      body: { userId: me?.user.id },
      label: label(t("hk.take")),
      scope,
    });
    if (r.state !== "failed") {
      setMineNow(true);
      setStatus("assigned");
    }
  };

  const tick = async (itemId: string, done: boolean, text: string) => {
    setTicks((m) => ({ ...m, [itemId]: done }));
    const r = await run({
      method: "PATCH",
      path: `${base}/items/${itemId}`,
      body: { done },
      label: label(`${done ? "✓" : "✗"} ${text}`),
      scope,
    });
    if (r.state === "failed") setTicks((m) => ({ ...m, [itemId]: !done }));
  };

  const inspect = async (result: "pass" | "fail") => {
    const r = await run({
      method: "POST",
      path: `${base}/inspect`,
      body: result === "fail" ? { result, note } : { result },
      label: label(result === "pass" ? t("hk.pass") : t("hk.fail")),
      scope,
    });
    if (r.state !== "failed") {
      setStatus(result === "pass" ? "ready" : "cleaning");
      setFailing(false);
      setNote("");
    }
  };

  return (
    <Screen
      title={t("hk.room", { number: d.roomNumber })}
      subtitle={`${d.roomTypeName}${d.floor !== null ? ` · ${t("hk.floor", { floor: d.floor })}` : ""}`}
      right={<BackButton />}
      refreshing={task.loading}
      onRefresh={task.reload}
      savedAt={task.savedAt}
    >
      <Card>
        <RowWrap>
          <Chip tone={HK_TONE[s]} label={t(`hk.status.${s}`)} />
          <Chip label={t(`hk.type.${d.type}`)} />
          {d.guestArriving ? <Chip tone="danger" label={t("hk.arriving")} /> : null}
        </RowWrap>
        <Txt muted>{t("hk.due", { time: clockIn(d.dueAt, tz) })}</Txt>
        {d.note ? <Txt>{d.note}</Txt> : null}
        {d.inspectionNote && s === "cleaning" ? (
          <Banner tone="danger">{t("hk.inspectorNote", { note: d.inspectionNote })}</Banner>
        ) : null}
      </Card>

      {!d.assignee && !mineNow && (s === "pending" || s === "assigned") ? (
        <Button big label={t("hk.take")} onPress={take} loading={busy} />
      ) : null}
      {isMine && (s === "assigned" || s === "pending") ? (
        <Button big label={t("hk.start")} onPress={() => act("start", "cleaning")} loading={busy} />
      ) : null}

      <SectionLabel>{t("hk.checklist")}</SectionLabel>
      <Card style={{ paddingVertical: 4 }}>
        {items.length === 0 ? <Txt muted>{t("hk.noChecklist")}</Txt> : null}
        {items.map((item, i) => {
          const editable = s === "cleaning" && isMine;
          return (
            <Pressable
              key={item.id}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: item.done, disabled: !editable }}
              disabled={!editable}
              onPress={() => tick(item.id, !item.done, item.label)}
              style={[styles.item, i < items.length - 1 && styles.itemBorder]}
            >
              <Ionicons
                name={item.done ? "checkmark-circle" : "ellipse-outline"}
                size={28}
                color={item.done ? colors.success : editable ? colors.primary : colors.input}
              />
              <Txt
                style={{ flex: 1, textDecorationLine: item.done ? "line-through" : "none" }}
                muted={item.done}
              >
                {item.label}
              </Txt>
            </Pressable>
          );
        })}
      </Card>

      {s === "cleaning" && isMine ? (
        <>
          {remaining > 0 ? <Txt muted>{t("hk.finishBlocked")}</Txt> : null}
          <Button
            big
            label={t("hk.finish")}
            onPress={() => act("finish", d.type === "stay_over" ? "ready" : "awaiting_inspection")}
            disabled={remaining > 0}
            loading={busy}
          />
        </>
      ) : null}

      {s === "awaiting_inspection" && can("housekeeping:inspect") ? (
        <>
          <SectionLabel>{t("hk.inspect")}</SectionLabel>
          {failing ? (
            <Card>
              <Field label={t("hk.failNote")} value={note} onChangeText={setNote} multiline />
              <RowWrap>
                <Button
                  variant="secondary"
                  label={t("common.cancel")}
                  onPress={() => setFailing(false)}
                />
                <Button
                  variant="danger"
                  label={t("hk.fail")}
                  onPress={() => inspect("fail")}
                  disabled={!note.trim()}
                  loading={busy}
                />
              </RowWrap>
            </Card>
          ) : (
            <View style={{ flexDirection: "row", gap: 10 }}>
              <Button
                style={{ flex: 1 }}
                big
                variant="secondary"
                label={t("hk.fail")}
                onPress={() => setFailing(true)}
              />
              <Button
                style={{ flex: 1 }}
                big
                label={t("hk.pass")}
                onPress={() => inspect("pass")}
                loading={busy}
              />
            </View>
          )}
        </>
      ) : null}
      <Gap />
    </Screen>
  );
}

const styles = StyleSheet.create({
  item: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12, minHeight: 52 },
  itemBorder: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
});
