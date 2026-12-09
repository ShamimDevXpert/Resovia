import { router, useLocalSearchParams } from "expo-router";
import { View } from "react-native";
import { BackButton } from "../../../../components/back";
import {
  Banner,
  Button,
  Card,
  Chip,
  ListRow,
  Loading,
  RowWrap,
  Screen,
  Txt,
} from "../../../../components/ui";
import { taka } from "../../../../lib/format";
import { useApi, useSubmit } from "../../../../lib/hooks";
import { useI18n } from "../../../../lib/i18n";
import { useSession } from "../../../../lib/session";
import type { Tone } from "../../../../lib/theme";
import type { Order, OrderItem } from "../../../../lib/types";

const KDS_TONE: Record<OrderItem["kdsStatus"], Tone> = {
  queued: "info",
  preparing: "warning",
  ready: "success",
  served: "neutral",
  void: "neutral",
};

/** An open order: what the kitchen is doing with each item; serve, add more, accept a QR order. */
export default function OrderScreen() {
  const { orderId } = useLocalSearchParams<{ orderId: string }>();
  const { t, locale } = useI18n();
  const { property } = useSession();
  const { run, busy } = useSubmit();
  const path = property ? `/properties/${property.id}/restaurant/orders/${orderId}` : null;
  const order = useApi<Order>(path);

  if (!order.data) {
    return (
      <Screen title={t("waiter.title")} right={<BackButton />}>
        {order.error ? <Banner tone="danger">{order.error}</Banner> : <Loading />}
      </Screen>
    );
  }
  const o = order.data;
  const name = (i: { name: string; nameBn: string | null }) =>
    locale === "bn" && i.nameBn ? i.nameBn : i.name;
  const live = o.items.filter((i) => i.kdsStatus !== "void");
  const action = async (what: "serve" | "accept", label: string) => {
    const r = await run({
      method: "POST",
      path: `${path}/${what}`,
      body: {},
      label: `${o.code}: ${label}`,
      scope: `order:${o.id}`,
    });
    if (r.state === "sent") void order.reload();
  };

  return (
    <Screen
      title={o.table?.name ?? o.room?.number ?? o.code}
      subtitle={`${o.code} · ${o.minutesOpen}′${o.covers ? ` · ${t("waiter.covers")} ${o.covers}` : ""}`}
      right={<BackButton />}
      refreshing={order.loading}
      onRefresh={order.reload}
      savedAt={order.savedAt}
    >
      {o.pendingCount > 0 ? (
        <Card>
          <Txt weight="medium">{t("waiter.awaiting")}</Txt>
          <Button
            variant="accent"
            label={t("waiter.acceptQr")}
            onPress={() => action("accept", t("waiter.acceptQr"))}
            loading={busy}
          />
        </Card>
      ) : null}
      <Card style={{ paddingVertical: 4 }}>
        {live.length === 0 ? <Txt muted>{t("waiter.orderEmpty")}</Txt> : null}
        {live.map((item, i) => (
          <ListRow
            key={item.id}
            last={i === live.length - 1}
            title={`${item.quantity} × ${name(item)}`}
            subtitle={
              [item.modifiers.map((m) => m.name).join(", "), item.note]
                .filter(Boolean)
                .join(" · ") || undefined
            }
            right={
              <View style={{ alignItems: "flex-end", gap: 4 }}>
                <Txt size={14}>{taka(item.lineTotalPaisa, locale)}</Txt>
                <Chip
                  tone={item.awaitingApproval ? "accent" : KDS_TONE[item.kdsStatus]}
                  label={
                    item.awaitingApproval
                      ? t("waiter.state.needs_approval")
                      : t(`waiter.kds.${item.kdsStatus}`)
                  }
                />
              </View>
            }
          />
        ))}
      </Card>
      <Card>
        <Line label={t("waiter.subtotal")} value={taka(o.subtotalPaisa, locale)} />
        {o.discountPaisa > 0 ? (
          <Line label={t("waiter.discount")} value={`−${taka(o.discountPaisa, locale)}`} />
        ) : null}
        {o.serviceChargePaisa > 0 ? (
          <Line label={t("waiter.service")} value={taka(o.serviceChargePaisa, locale)} />
        ) : null}
        {o.vatPaisa > 0 ? <Line label={t("waiter.vat")} value={taka(o.vatPaisa, locale)} /> : null}
        <Line bold label={t("waiter.total")} value={taka(o.totalPaisa, locale)} />
      </Card>
      <RowWrap>
        <Button
          style={{ flex: 1 }}
          variant="secondary"
          label={t("waiter.addItems")}
          onPress={() =>
            router.push(
              `/waiter/new?orderId=${o.id}&tableName=${encodeURIComponent(o.table?.name ?? o.code)}` as never,
            )
          }
        />
        <Button
          style={{ flex: 1 }}
          label={o.readyCount > 0 ? `${t("waiter.serve")} (${o.readyCount})` : t("waiter.serve")}
          onPress={() => action("serve", t("waiter.serve"))}
          disabled={o.readyCount === 0}
          loading={busy}
        />
      </RowWrap>
      <Txt muted size={13}>
        {t("waiter.settleOnPos")}
      </Txt>
    </Screen>
  );
}

function Line({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
      <Txt weight={bold ? "bold" : "regular"} muted={!bold}>
        {label}
      </Txt>
      <Txt weight={bold ? "bold" : "regular"}>{value}</Txt>
    </View>
  );
}
