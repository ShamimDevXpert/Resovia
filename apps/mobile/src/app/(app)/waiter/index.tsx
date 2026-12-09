import { router } from "expo-router";
import { Pressable, StyleSheet, View } from "react-native";
import { Banner, Button, Chip, Empty, Loading, RowWrap, Screen, Txt } from "../../../components/ui";
import { taka } from "../../../lib/format";
import { useApi } from "../../../lib/hooks";
import { useI18n } from "../../../lib/i18n";
import { useOutlet } from "../../../lib/outlet";
import { useSession } from "../../../lib/session";
import { colors, radius, toneColors } from "../../../lib/theme";
import type { PosBoard } from "../../../lib/types";
import { TABLE_TONE } from "../../../components/tones";

/** The floor: every table with its state; tap a free one to order, a busy one to see it. */
export default function Tables() {
  const { t, locale } = useI18n();
  const { property } = useSession();
  const { outlet, outlets, choose, loading } = useOutlet();
  const board = useApi<PosBoard>(
    property && outlet ? `/properties/${property.id}/restaurant/outlets/${outlet.id}/pos` : null,
  );

  return (
    <Screen
      title={t("waiter.title")}
      subtitle={outlet?.name ?? property?.name}
      refreshing={board.loading}
      onRefresh={board.reload}
      savedAt={board.savedAt}
      right={
        <Button
          variant="secondary"
          label={t("waiter.newOrder")}
          onPress={() => router.push("/waiter/new" as never)}
          disabled={!outlet}
        />
      }
    >
      {outlets.length > 1 ? (
        <RowWrap>
          {outlets.map((o) => (
            <Button
              key={o.id}
              variant={o.id === outlet?.id ? "primary" : "secondary"}
              label={o.name}
              onPress={() => choose(o.id)}
            />
          ))}
        </RowWrap>
      ) : null}
      {!outlet && !loading ? <Empty text={t("waiter.noOutlet")} /> : null}
      {board.error && !board.data ? <Banner tone="danger">{board.error}</Banner> : null}
      {outlet && !board.data && board.loading ? <Loading /> : null}
      <View style={styles.grid}>
        {(board.data?.tables ?? []).map((table) => {
          const c = toneColors(TABLE_TONE[table.state]);
          const busy = table.order !== null;
          return (
            <Pressable
              key={table.id}
              accessibilityRole="button"
              accessibilityLabel={`${table.name}, ${t(`waiter.state.${table.state}`)}`}
              disabled={table.state === "closed"}
              onPress={() =>
                router.push(
                  (busy
                    ? `/waiter/order/${table.order!.id}`
                    : `/waiter/new?tableId=${table.id}&tableName=${encodeURIComponent(table.name)}`) as never,
                )
              }
              style={({ pressed }) => [
                styles.table,
                {
                  borderColor: busy ? c.fg : colors.border,
                  opacity: pressed ? 0.8 : table.state === "closed" ? 0.5 : 1,
                },
              ]}
            >
              <Txt weight="bold" size={18}>
                {table.name}
              </Txt>
              <Chip tone={TABLE_TONE[table.state]} label={t(`waiter.state.${table.state}`)} />
              {table.order ? (
                <>
                  <Txt size={13} muted>
                    {taka(table.order.totalPaisa, locale)} · {table.order.minutesOpen}′
                  </Txt>
                  {table.order.readyCount > 0 ? (
                    <Chip tone="success" label={t("waiter.ready", { n: table.order.readyCount })} />
                  ) : null}
                </>
              ) : (
                <Txt size={13} muted>
                  {table.seats} ◦
                </Txt>
              )}
            </Pressable>
          );
        })}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  table: {
    width: "31%",
    minHeight: 112,
    backgroundColor: colors.card,
    borderRadius: radius,
    borderWidth: 1.5,
    padding: 10,
    gap: 6,
  },
});
