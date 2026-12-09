import { Ionicons } from "@expo/vector-icons";
import { Pressable, StyleSheet, View } from "react-native";
import { addDays, MAX_NIGHTS, type Stay } from "../lib/guest";
import { useI18n } from "../lib/i18n";
import { shortDate } from "../lib/format";
import { colors } from "../lib/theme";
import { Stepper, Txt } from "./ui";

/**
 * Dates and party without a calendar library: the check-in day moves with
 * ‹ ›, nights and guests with − +. Enough for a phone, and Bangla-safe.
 */
export function StayForm({
  stay,
  onChange,
  today,
}: {
  stay: Stay;
  onChange: (s: Stay) => void;
  today: string;
}) {
  const { t, locale } = useI18n();
  const move = (n: number) => onChange({ ...stay, checkIn: addDays(stay.checkIn, n) });
  const atStart = stay.checkIn <= today;
  const atEnd = stay.checkIn >= addDays(today, 365);
  return (
    <View style={{ gap: 6 }}>
      <View style={styles.dateRow}>
        <Txt size={13} weight="medium" muted style={{ flex: 1 }}>
          {t("search.checkIn")}
        </Txt>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${t("search.checkIn")} −1`}
          disabled={atStart}
          onPress={() => move(-1)}
          style={[styles.arrow, atStart && { opacity: 0.4 }]}
          hitSlop={6}
        >
          <Ionicons name="chevron-back" size={18} color={colors.primary} />
        </Pressable>
        <Txt weight="bold" style={{ minWidth: 110, textAlign: "center" }} testID="check-in">
          {shortDate(stay.checkIn, locale)}
        </Txt>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${t("search.checkIn")} +1`}
          disabled={atEnd}
          onPress={() => move(1)}
          style={[styles.arrow, atEnd && { opacity: 0.4 }]}
          hitSlop={6}
        >
          <Ionicons name="chevron-forward" size={18} color={colors.primary} />
        </Pressable>
      </View>
      <Stepper
        label={t("search.nights")}
        value={stay.nights}
        min={1}
        max={MAX_NIGHTS}
        onChange={(nights) => onChange({ ...stay, nights })}
      />
      <Stepper
        label={t("search.adults")}
        value={stay.adults}
        min={1}
        max={20}
        onChange={(adults) => onChange({ ...stay, adults })}
      />
      <Stepper
        label={t("search.children")}
        value={stay.children}
        min={0}
        max={10}
        onChange={(children) => onChange({ ...stay, children })}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  dateRow: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44 },
  arrow: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.input,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.card,
  },
});
