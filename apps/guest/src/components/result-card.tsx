import { Image, Pressable, StyleSheet, View } from "react-native";
import { useI18n } from "../lib/i18n";
import { taka } from "../lib/format";
import { colors, radius } from "../lib/theme";
import type { SearchItem } from "../lib/types";
import { Chip, Txt } from "./ui";

export function ResultCard({ item, onPress }: { item: SearchItem; onPress: () => void }) {
  const { t, locale } = useI18n();
  const place = [item.area, item.city].filter(Boolean).join(", ");
  const tagline = item.tagline[locale] || item.tagline.en;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [styles.card, pressed && { opacity: 0.9 }]}
      testID="result-card"
    >
      {item.cover ? (
        <Image source={{ uri: item.cover }} style={styles.cover} resizeMode="cover" />
      ) : (
        <View style={[styles.cover, styles.noCover]}>
          <Txt weight="bold" size={28} style={{ color: colors.primary }}>
            {item.name.slice(0, 1)}
          </Txt>
        </View>
      )}
      <View style={styles.body}>
        <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
          <View style={{ flex: 1 }}>
            <Txt weight="bold" size={16}>
              {item.name}
            </Txt>
            {place ? (
              <Txt muted size={13}>
                {place}
              </Txt>
            ) : null}
          </View>
          <Chip
            tone={item.rating ? "accent" : "neutral"}
            label={
              item.rating
                ? t("search.reviews", { rating: item.rating.toFixed(1), count: item.reviewCount })
                : t("search.noReviews")
            }
          />
        </View>
        {tagline ? (
          <Txt size={13} numberOfLines={2}>
            {tagline}
          </Txt>
        ) : null}
        {item.stayPrice !== null && item.nights ? (
          <Txt weight="bold">
            {t("search.stayPrice", { price: taka(item.stayPrice, locale), nights: item.nights })}
          </Txt>
        ) : item.fromPrice !== null ? (
          <Txt weight="medium">{t("search.from", { price: taka(item.fromPrice, locale) })}</Txt>
        ) : null}
        {item.nights && !item.available ? (
          <Txt size={13} style={{ color: colors.danger }}>
            {t("search.soldOut")}
          </Txt>
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.card,
    borderRadius: radius,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    overflow: "hidden",
  },
  cover: { width: "100%", height: 150, backgroundColor: colors.muted },
  noCover: { alignItems: "center", justifyContent: "center", backgroundColor: colors.secondary },
  body: { padding: 14, gap: 6 },
});
