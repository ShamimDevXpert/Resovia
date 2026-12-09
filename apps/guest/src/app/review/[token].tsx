import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { BackButton } from "../../components/back";
import { Banner, Button, Card, Field, Loading, Screen, Txt } from "../../components/ui";
import { ApiError } from "../../lib/api";
import { shortDate } from "../../lib/format";
import { useLoad } from "../../lib/hooks";
import { useI18n } from "../../lib/i18n";
import { useSession } from "../../lib/session";
import { colors } from "../../lib/theme";
import type { ReviewForm } from "../../lib/types";

/** 1-5 stars and an optional comment, once per stay (the property decides what is published). */
export default function ReviewScreen() {
  const token = String(useLocalSearchParams<{ token: string }>().token);
  const { api } = useSession();
  const { t, locale } = useI18n();
  const form = useLoad(
    () => api.get<ReviewForm>(`/public/review/${encodeURIComponent(token)}`),
    [token],
  );
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const d = form.data;

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.post(`/public/review/${encodeURIComponent(token)}`, {
        rating,
        comment: comment.trim() || null,
      });
      await form.reload();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("common.error"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen
      title={t("review.title")}
      subtitle={d?.propertyName}
      left={<BackButton />}
      offline={form.offline}
    >
      {!d ? (
        form.error && !form.offline ? (
          <Banner tone="danger">{form.error}</Banner>
        ) : (
          <Loading />
        )
      ) : null}
      {d ? (
        <Card>
          <Txt muted size={13}>
            {t("trips.dates", {
              from: shortDate(d.checkIn, locale),
              to: shortDate(d.checkOut, locale),
            })}
          </Txt>
          {d.submitted ? (
            <>
              <Txt size={24} style={{ color: colors.accent }}>
                {"★".repeat(d.rating ?? 0)}
              </Txt>
              {d.comment ? <Txt>{d.comment}</Txt> : null}
              <Banner tone="success">{t("review.thanks")}</Banner>
              <Button variant="secondary" label={t("common.back")} onPress={() => router.back()} />
            </>
          ) : !d.open ? (
            <Banner tone="neutral">{t("review.closed")}</Banner>
          ) : (
            <>
              <Txt weight="bold">{t("review.rating")}</Txt>
              <View style={{ flexDirection: "row", gap: 6 }}>
                {[1, 2, 3, 4, 5].map((n) => (
                  <Pressable
                    key={n}
                    accessibilityRole="button"
                    accessibilityLabel={`${n}`}
                    accessibilityState={{ selected: n <= rating }}
                    onPress={() => setRating(n)}
                    hitSlop={6}
                  >
                    <Txt size={36} style={{ color: n <= rating ? colors.accent : colors.border }}>
                      ★
                    </Txt>
                  </Pressable>
                ))}
              </View>
              <Field
                label={t("review.comment")}
                value={comment}
                onChangeText={setComment}
                multiline
                maxLength={2000}
              />
              {error ? <Banner tone="danger">{error}</Banner> : null}
              <Button
                label={t("review.submit")}
                disabled={rating === 0}
                loading={busy}
                onPress={() => void submit()}
              />
            </>
          )}
        </Card>
      ) : null}
    </Screen>
  );
}
