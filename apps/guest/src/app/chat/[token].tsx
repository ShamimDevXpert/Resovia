import { useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
  type ScrollViewInstance,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { BackButton } from "../../components/back";
import { Banner, Button, Empty, Title, Txt } from "../../components/ui";
import { ApiError } from "../../lib/api";
import { dateTime } from "../../lib/format";
import { useLoad } from "../../lib/hooks";
import { useI18n } from "../../lib/i18n";
import { useSession } from "../../lib/session";
import { colors, fonts } from "../../lib/theme";
import type { StayView } from "../../lib/types";

/**
 * Chat with the property, on the same stay link the hotel sends by SMS
 * (Guests & Chat on the staff side). Refreshes every 10 seconds while open.
 */
export default function ChatScreen() {
  const token = String(useLocalSearchParams<{ token: string }>().token);
  const { api } = useSession();
  const { t, locale } = useI18n();
  const stay = useLoad(
    () => api.get<StayView>(`/public/stay/${encodeURIComponent(token)}`),
    [token],
  );
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scroll = useRef<ScrollViewInstance>(null);

  useEffect(() => {
    const timer = setInterval(() => void stay.reload(), 10_000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const send = async () => {
    const body = draft.trim();
    if (!body) return;
    setSending(true);
    setError(null);
    try {
      await api.post(`/public/stay/${encodeURIComponent(token)}/messages`, { body });
      setDraft("");
      await stay.reload();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("common.error"));
    } finally {
      setSending(false);
    }
  };

  const d = stay.data;
  const family = (locale === "bn" ? fonts.bangla : fonts.latin).regular;
  return (
    <SafeAreaView edges={["top", "bottom"]} style={{ flex: 1, backgroundColor: colors.background }}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <View style={styles.header}>
          <BackButton />
          <View style={{ flex: 1 }}>
            <Title>{d?.property.name ?? t("chat.title")}</Title>
            {d ? (
              <Txt muted size={13}>
                {t("trips.code", { code: d.booking.code })}
              </Txt>
            ) : null}
          </View>
        </View>
        <ScrollView
          ref={scroll}
          contentContainerStyle={{ padding: 16, gap: 8 }}
          onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: false })}
        >
          {stay.error && !d ? <Banner tone="danger">{stay.error}</Banner> : null}
          {d && d.messages.length === 0 ? <Empty text={t("chat.empty")} /> : null}
          {d?.messages.map((m) => {
            const mine = m.sender === "guest";
            return (
              <View key={m.id} style={[styles.bubble, mine ? styles.mine : styles.theirs]}>
                <Txt
                  size={12}
                  weight="medium"
                  style={{ color: mine ? colors.primaryForeground : colors.mutedForeground }}
                >
                  {mine ? t("chat.you") : (m.authorName ?? d.property.name)} ·{" "}
                  {dateTime(m.createdAt, locale)}
                </Txt>
                <Txt style={{ color: mine ? colors.primaryForeground : colors.foreground }}>
                  {m.body}
                </Txt>
              </View>
            );
          })}
        </ScrollView>
        {error ? (
          <View style={{ paddingHorizontal: 16 }}>
            <Banner tone="danger">{error}</Banner>
          </View>
        ) : null}
        {d && !d.chatOpen ? (
          <View style={{ padding: 16 }}>
            <Banner tone="neutral">{t("trips.chatClosed")}</Banner>
          </View>
        ) : (
          <View style={styles.composer}>
            <TextInput
              value={draft}
              onChangeText={setDraft}
              placeholder={t("chat.placeholder")}
              placeholderTextColor={colors.mutedForeground}
              multiline
              maxLength={2000}
              style={[styles.input, { fontFamily: family }]}
            />
            <Button
              label={t("chat.send")}
              loading={sending}
              disabled={!draft.trim()}
              onPress={() => void send()}
            />
          </View>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
    paddingTop: 16,
  },
  bubble: { maxWidth: "85%", borderRadius: 14, padding: 10, gap: 2 },
  mine: { alignSelf: "flex-end", backgroundColor: colors.primary },
  theirs: {
    alignSelf: "flex-start",
    backgroundColor: colors.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  composer: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 8,
    padding: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    backgroundColor: colors.card,
  },
  input: {
    flex: 1,
    minHeight: 44,
    maxHeight: 120,
    borderWidth: 1,
    borderColor: colors.input,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
    color: colors.foreground,
  },
});
