import { router, useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { BackButton } from "../../../components/back";
import {
  Banner,
  Button,
  Card,
  Empty,
  Loading,
  RowWrap,
  Screen,
  SectionLabel,
  Txt,
} from "../../../components/ui";
import { taka } from "../../../lib/format";
import { useApi, useSubmit } from "../../../lib/hooks";
import { useI18n } from "../../../lib/i18n";
import { useOutlet } from "../../../lib/outlet";
import { useSession } from "../../../lib/session";
import { colors } from "../../../lib/theme";
import type { MenuItem, PosBoard } from "../../../lib/types";

/**
 * Take an order: pick items from the outlet's menu and send them to the
 * kitchen. With ?orderId it adds to an open order instead. Works offline: the
 * order is queued with its idempotency key and reaches the kitchen on reconnect.
 */
export default function NewOrder() {
  const { tableId, tableName, orderId } = useLocalSearchParams<{
    tableId?: string;
    tableName?: string;
    orderId?: string;
  }>();
  const { t, locale } = useI18n();
  const { property } = useSession();
  const { outlet } = useOutlet();
  const { run, busy } = useSubmit();
  const board = useApi<PosBoard>(
    property && outlet ? `/properties/${property.id}/restaurant/outlets/${outlet.id}/pos` : null,
  );
  const [cart, setCart] = useState<Record<string, number>>({});
  const [covers, setCovers] = useState(2);
  const menu = useMemo(() => board.data?.menu ?? [], [board.data]);
  const items = useMemo(() => new Map(menu.flatMap((c) => c.items).map((i) => [i.id, i])), [menu]);
  const lines = Object.entries(cart).filter(([, q]) => q > 0);
  const total = lines.reduce((s, [id, q]) => s + (items.get(id)?.pricePaisa ?? 0) * q, 0);
  const count = lines.reduce((s, [, q]) => s + q, 0);
  const name = (i: { name: string; nameBn: string | null }) =>
    locale === "bn" && i.nameBn ? i.nameBn : i.name;

  const add = (item: MenuItem, delta: number) =>
    setCart((c) => ({ ...c, [item.id]: Math.max(0, Math.min(99, (c[item.id] ?? 0) + delta)) }));

  const send = async () => {
    if (!property || !outlet) return;
    const payload = lines.map(([menuItemId, quantity]) => ({ menuItemId, quantity }));
    const r = orderId
      ? await run({
          method: "POST",
          path: `/properties/${property.id}/restaurant/orders/${orderId}/items`,
          body: { items: payload },
          label: `${t("waiter.addItems")} (${count})`,
          scope: `order:${orderId}`,
        })
      : await run({
          method: "POST",
          path: `/properties/${property.id}/restaurant/outlets/${outlet.id}/orders`,
          body: {
            type: tableId ? "dine_in" : "takeaway",
            tableId: tableId ?? null,
            covers: tableId ? covers : null,
            items: payload,
          },
          label: `${t("waiter.newOrder")}${tableName ? ` · ${tableName}` : ""} (${count})`,
        });
    if (r.state === "failed") return;
    setCart({});
    if (r.state === "sent" && !orderId) {
      const created = r.data as { id: string };
      router.replace(`/waiter/order/${created.id}` as never);
    } else {
      router.back();
    }
  };

  return (
    <Screen
      title={orderId ? t("waiter.addItems") : t("waiter.newOrder")}
      subtitle={tableName ?? outlet?.name}
      right={<BackButton />}
      savedAt={board.savedAt}
    >
      {!orderId && tableId ? (
        <Card>
          <View style={styles.qtyRow}>
            <Txt weight="medium" style={{ flex: 1 }}>
              {t("waiter.covers")}
            </Txt>
            <Stepper value={covers} onChange={setCovers} min={1} />
          </View>
        </Card>
      ) : null}
      {board.error && !board.data ? <Banner tone="danger">{board.error}</Banner> : null}
      {!board.data && board.loading ? <Loading /> : null}
      {board.data && menu.length === 0 ? <Empty text={t("waiter.menuEmpty")} /> : null}
      {menu.map((cat) => (
        <View key={cat.id} style={{ gap: 8 }}>
          <SectionLabel>{name(cat)}</SectionLabel>
          <Card style={{ paddingVertical: 4 }}>
            {cat.items.map((item, i) => (
              <View
                key={item.id}
                style={[styles.qtyRow, i < cat.items.length - 1 && styles.border]}
              >
                <Pressable style={{ flex: 1, paddingVertical: 10 }} onPress={() => add(item, 1)}>
                  <Txt weight="medium">{name(item)}</Txt>
                  <Txt muted size={13}>
                    {taka(item.pricePaisa, locale)}
                  </Txt>
                </Pressable>
                <Stepper
                  value={cart[item.id] ?? 0}
                  onChange={(v) => add(item, v - (cart[item.id] ?? 0))}
                  min={0}
                />
              </View>
            ))}
          </Card>
        </View>
      ))}
      {count > 0 ? (
        <Button
          big
          label={`${t("waiter.send")} · ${t("waiter.cart", { n: count, amount: taka(total, locale) })}`}
          onPress={send}
          loading={busy}
        />
      ) : null}
    </Screen>
  );
}

function Stepper({
  value,
  onChange,
  min,
}: {
  value: number;
  onChange: (v: number) => void;
  min: number;
}) {
  return (
    <RowWrap gap={4}>
      <Pressable
        accessibilityLabel="−"
        onPress={() => onChange(Math.max(min, value - 1))}
        style={styles.step}
        hitSlop={6}
      >
        <Txt weight="bold" size={20} style={{ color: colors.primary }}>
          −
        </Txt>
      </Pressable>
      <Txt weight="bold" style={{ minWidth: 28, textAlign: "center" }}>
        {value}
      </Txt>
      <Pressable
        accessibilityLabel="+"
        onPress={() => onChange(value + 1)}
        style={styles.step}
        hitSlop={6}
      >
        <Txt weight="bold" size={20} style={{ color: colors.primary }}>
          +
        </Txt>
      </Pressable>
    </RowWrap>
  );
}

const styles = StyleSheet.create({
  qtyRow: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 56 },
  border: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  step: {
    width: 40,
    height: 40,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: "center",
    justifyContent: "center",
  },
});
