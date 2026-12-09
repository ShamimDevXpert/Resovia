import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { HK_TONE } from "../../../components/tones";
import {
  Banner,
  Card,
  Chip,
  Empty,
  ListRow,
  Loading,
  RowWrap,
  Screen,
  Tabs,
  Txt,
} from "../../../components/ui";
import { clockIn } from "../../../lib/format";
import { useApi } from "../../../lib/hooks";
import { useT } from "../../../lib/i18n";
import { useSession } from "../../../lib/session";
import type { HkBoard, HkTask } from "../../../lib/types";

type Tab = "mine" | "open" | "inspect";

/** Housekeeping home: my rooms first, then unassigned ones to take; supervisors also inspect. */
export default function HousekeepingHome() {
  const t = useT();
  const { property, me, can } = useSession();
  const canInspect = can("housekeeping:inspect");
  const [tab, setTab] = useState<Tab>("mine");
  const board = useApi<HkBoard>(property ? `/properties/${property.id}/housekeeping/tasks` : null);
  const myId = me?.user.id;
  const tasks = board.data?.tasks ?? [];
  const lists: Record<Tab, HkTask[]> = {
    mine: tasks.filter((x) => x.assignee?.id === myId && x.status !== "awaiting_inspection"),
    open: tasks.filter((x) => !x.assignee && x.status !== "awaiting_inspection"),
    inspect: tasks.filter((x) => x.status === "awaiting_inspection"),
  };
  const shown = lists[tab];
  const tz = board.data?.timeZone ?? property?.timezone ?? "Asia/Dhaka";

  return (
    <Screen
      title={canInspect ? t("hk.titleAll") : t("hk.title")}
      subtitle={property?.name}
      refreshing={board.loading}
      onRefresh={board.reload}
      savedAt={board.savedAt}
    >
      <Tabs<Tab>
        value={tab}
        onChange={setTab}
        items={[
          { key: "mine", label: t("hk.mine"), count: lists.mine.length },
          { key: "open", label: t("hk.all"), count: lists.open.length },
          ...(canInspect
            ? [{ key: "inspect" as const, label: t("hk.inspect"), count: lists.inspect.length }]
            : []),
        ]}
      />
      {board.error && !board.data ? <Banner tone="danger">{board.error}</Banner> : null}
      {!board.data && board.loading ? <Loading /> : null}
      {board.data && shown.length === 0 ? <Empty text={t("hk.empty")} /> : null}
      {shown.length > 0 ? (
        <Card>
          {shown.map((task, i) => (
            <ListRow
              key={task.id}
              last={i === shown.length - 1}
              onPress={() => router.push(`/housekeeping/${task.id}` as never)}
              title={
                <RowWrap>
                  <Txt weight="bold" size={17}>
                    {t("hk.room", { number: task.roomNumber })}
                  </Txt>
                  {task.guestArriving ? <Chip tone="danger" label={t("hk.arriving")} /> : null}
                </RowWrap>
              }
              subtitle={
                <View style={{ gap: 4 }}>
                  <Txt muted size={13}>
                    {t(`hk.type.${task.type}`)} · {t("hk.due", { time: clockIn(task.dueAt, tz) })}
                  </Txt>
                  <RowWrap>
                    <Chip tone={HK_TONE[task.status]} label={t(`hk.status.${task.status}`)} />
                    {task.checklist.total > 0 ? (
                      <Chip
                        label={t("hk.progress", {
                          done: task.checklist.done,
                          total: task.checklist.total,
                        })}
                      />
                    ) : null}
                    {task.failCount > 0 ? (
                      <Chip tone="danger" label={`↺ ${task.failCount}`} />
                    ) : null}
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
