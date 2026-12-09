import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";
import { useToast } from "../../components/toast";
import {
  Banner,
  Button,
  Card,
  Chip,
  Gap,
  ListRow,
  RowWrap,
  Screen,
  SectionLabel,
  Txt,
} from "../../components/ui";
import { APP_VERSION } from "../../lib/config";
import { useI18n, type Locale } from "../../lib/i18n";
import { pushState, registerForPush, type PushState } from "../../lib/push";
import type { QueuedWrite } from "../../lib/queue/core";
import { useSession } from "../../lib/session";

const LANGUAGES: { key: Locale; label: string }[] = [
  { key: "en", label: "English" },
  { key: "bn", label: "বাংলা" },
];

/**
 * Account, business and property switch, language, notifications, the sync
 * queue (what is waiting, what the server refused) and sign out.
 */
export default function More() {
  const { t, locale, setLocale } = useI18n();
  const toast = useToast();
  const {
    me,
    tenantId,
    propertyId,
    property,
    api,
    queue,
    online,
    signOut,
    switchTenant,
    switchProperty,
  } = useSession();
  const [writes, setWrites] = useState<QueuedWrite[]>([]);
  const [push, setPush] = useState<PushState | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [confirmOut, setConfirmOut] = useState(false);

  useEffect(() => {
    const update = () => void queue.list().then(setWrites);
    update();
    return queue.subscribe(update);
  }, [queue]);

  useEffect(() => {
    void pushState()
      .then(setPush)
      .catch(() => setPush("unsupported"));
  }, []);

  const enablePush = useCallback(async () => {
    try {
      setPush(await registerForPush(api, locale, { ask: true }));
    } catch {
      toast.show(t("common.error"), "danger");
    }
  }, [api, locale, toast, t]);

  const syncNow = useCallback(async () => {
    setSyncing(true);
    try {
      await queue.flush({ force: true });
    } finally {
      setSyncing(false);
    }
  }, [queue]);

  const doSignOut = useCallback(async () => {
    if (writes.length > 0 && !confirmOut) {
      setConfirmOut(true);
      return;
    }
    await signOut();
  }, [writes.length, confirmOut, signOut]);

  const properties = me?.current?.properties ?? [];
  const memberships = me?.memberships ?? [];
  const time = (ms: number) =>
    new Intl.DateTimeFormat(locale === "bn" ? "bn-BD" : "en-GB", {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(ms));

  return (
    <Screen title={t("more.title")} subtitle={property?.name}>
      <Card>
        <Txt weight="bold">{t("more.account", { name: me?.user.name ?? "" })}</Txt>
        <Txt muted size={13}>
          {me?.user.email || me?.user.phoneNumber || ""}
        </Txt>
      </Card>

      {memberships.length > 1 ? (
        <>
          <SectionLabel>{t("more.business")}</SectionLabel>
          <Card style={{ padding: 0 }}>
            {memberships.map((m, i) => (
              <ListRow
                key={m.tenantId}
                last={i === memberships.length - 1}
                title={m.tenantName}
                right={m.tenantId === tenantId ? <Chip label="✓" tone="success" /> : null}
                onPress={m.tenantId === tenantId ? undefined : () => void switchTenant(m.tenantId)}
              />
            ))}
          </Card>
        </>
      ) : null}

      {properties.length > 1 ? (
        <>
          <SectionLabel>{t("more.property")}</SectionLabel>
          <Card style={{ padding: 0 }}>
            {properties.map((p, i) => (
              <ListRow
                key={p.id}
                last={i === properties.length - 1}
                title={p.name}
                right={p.id === propertyId ? <Chip label="✓" tone="success" /> : null}
                onPress={p.id === propertyId ? undefined : () => switchProperty(p.id)}
              />
            ))}
          </Card>
        </>
      ) : null}

      <SectionLabel>{t("more.language")}</SectionLabel>
      <RowWrap>
        {LANGUAGES.map((l) => (
          <Button
            key={l.key}
            label={l.label}
            variant={l.key === locale ? "primary" : "secondary"}
            onPress={() => setLocale(l.key)}
          />
        ))}
      </RowWrap>

      <SectionLabel>{t("more.notifications")}</SectionLabel>
      <Card>
        {push === "on" ? (
          <Txt>{t("more.notificationsOn")}</Txt>
        ) : push === "unsupported" ? (
          <Txt muted>{t("more.notificationsUnsupported")}</Txt>
        ) : push === "off" ? (
          <View style={{ gap: 10 }}>
            <Txt>{t("more.notificationsOff")}</Txt>
            <Button label={t("more.enable")} onPress={() => void enablePush()} />
          </View>
        ) : (
          <Txt muted>{t("common.loading")}</Txt>
        )}
      </Card>

      <SectionLabel>{t("more.sync")}</SectionLabel>
      <Card style={{ padding: writes.length ? 0 : undefined }}>
        {writes.length === 0 ? (
          <Txt muted>{t("more.queueEmpty")}</Txt>
        ) : (
          writes.map((w, i) => (
            <ListRow
              key={w.id}
              last={i === writes.length - 1}
              title={w.label}
              subtitle={
                w.status === "failed"
                  ? `${t("more.failed")}${w.error ? `: ${w.error}` : ""}`
                  : t("more.pendingSince", { time: time(w.createdAt) })
              }
              right={
                <RowWrap gap={6}>
                  {w.status === "failed" ? (
                    <Button
                      label={t("common.retry")}
                      variant="secondary"
                      onPress={() => void queue.retry(w.id)}
                    />
                  ) : null}
                  <Button
                    label={t("more.discard")}
                    variant="ghost"
                    onPress={() => void queue.discard(w.id)}
                  />
                </RowWrap>
              }
            />
          ))
        )}
      </Card>
      {writes.length > 0 ? (
        <>
          <Gap h={8} />
          <Button
            label={t("more.syncNow")}
            variant="secondary"
            loading={syncing}
            disabled={!online}
            onPress={() => void syncNow()}
          />
        </>
      ) : null}

      <Gap h={24} />
      {confirmOut ? (
        <>
          <Banner tone="warning">{t("more.signOutQueued", { n: writes.length })}</Banner>
          <Gap h={8} />
        </>
      ) : null}
      <Button
        label={confirmOut ? t("more.signOutAnyway") : t("more.signOut")}
        variant={confirmOut ? "danger" : "secondary"}
        onPress={() => void doSignOut()}
      />
      <Gap h={16} />
      <Txt muted size={12} style={{ textAlign: "center" }}>
        {t("more.version", { v: APP_VERSION })}
      </Txt>
    </Screen>
  );
}
