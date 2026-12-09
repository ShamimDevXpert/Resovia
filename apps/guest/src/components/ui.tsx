import type { ReactNode } from "react";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type TextProps,
  type TextStyle,
  type ViewStyle,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useI18n } from "../lib/i18n";
import { colors, fonts, radius, toneColors, type Tone } from "../lib/theme";

/* ---------- text ---------- */

type Weight = "regular" | "medium" | "bold";

/** Text in Inter, or Hind Siliguri when the app is in Bangla. */
export function Txt({
  weight = "regular",
  muted,
  size = 15,
  style,
  ...rest
}: TextProps & { weight?: Weight; muted?: boolean; size?: number; style?: StyleProp<TextStyle> }) {
  const { locale } = useI18n();
  const family = (locale === "bn" ? fonts.bangla : fonts.latin)[weight];
  return (
    <Text
      {...rest}
      style={[
        {
          fontFamily: family,
          fontSize: size,
          // Bangla needs more line height for its vowel signs.
          lineHeight: Math.round(size * (locale === "bn" ? 1.55 : 1.35)),
          color: muted ? colors.mutedForeground : colors.foreground,
        },
        style,
      ]}
    />
  );
}

export const Title = ({ children }: { children: ReactNode }) => (
  <Txt weight="bold" size={22}>
    {children}
  </Txt>
);

/* ---------- layout ---------- */

/** Page anatomy: title, subtitle, actions, then content. */
export function Screen({
  title,
  subtitle,
  left,
  right,
  children,
  refreshing,
  onRefresh,
  offline,
  scroll = true,
}: {
  title: string;
  subtitle?: string | null;
  left?: ReactNode;
  right?: ReactNode;
  children: ReactNode;
  refreshing?: boolean;
  onRefresh?: () => void;
  offline?: boolean;
  scroll?: boolean;
}) {
  const { t } = useI18n();
  const header = (
    <View style={styles.header}>
      {left}
      <View style={{ flex: 1 }}>
        <Title>{title}</Title>
        {subtitle ? <Txt muted>{subtitle}</Txt> : null}
      </View>
      {right}
    </View>
  );
  const banners = offline ? <Banner tone="warning">{t("common.offline")}</Banner> : null;
  return (
    <SafeAreaView edges={["top"]} style={styles.page}>
      {scroll ? (
        <ScrollView
          contentContainerStyle={styles.content}
          refreshControl={
            onRefresh ? (
              <RefreshControl
                refreshing={Boolean(refreshing)}
                onRefresh={onRefresh}
                tintColor={colors.primary}
              />
            ) : undefined
          }
        >
          {header}
          {banners}
          {children}
        </ScrollView>
      ) : (
        <View style={[styles.content, { flex: 1 }]}>
          {header}
          {banners}
          {children}
        </View>
      )}
    </SafeAreaView>
  );
}

export const Card = ({
  children,
  style,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}) => <View style={[styles.card, style]}>{children}</View>;

export const Gap = ({ h = 12 }: { h?: number }) => <View style={{ height: h }} />;

export const RowWrap = ({ children, gap = 8 }: { children: ReactNode; gap?: number }) => (
  <View style={{ flexDirection: "row", flexWrap: "wrap", gap, alignItems: "center" }}>
    {children}
  </View>
);

/* ---------- controls ---------- */

type Variant = "primary" | "secondary" | "danger" | "ghost" | "accent";

export function Button({
  label,
  onPress,
  variant = "primary",
  disabled,
  loading,
  big,
  style,
}: {
  label: string;
  onPress: () => void;
  variant?: Variant;
  disabled?: boolean;
  loading?: boolean;
  big?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const palette: Record<Variant, { bg: string; fg: string; border?: string }> = {
    primary: { bg: colors.primary, fg: colors.primaryForeground },
    accent: { bg: colors.accent, fg: colors.accentForeground },
    secondary: { bg: colors.card, fg: colors.foreground, border: colors.border },
    danger: { bg: colors.danger, fg: "#fff" },
    ghost: { bg: "transparent", fg: colors.primary },
  };
  const p = palette[variant];
  const off = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: off, busy: loading }}
      onPress={off ? undefined : onPress}
      style={({ pressed }) => [
        styles.button,
        big && styles.buttonBig,
        {
          backgroundColor: p.bg,
          borderColor: p.border ?? p.bg,
          opacity: off ? 0.5 : pressed ? 0.85 : 1,
        },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={p.fg} />
      ) : (
        <Txt weight="bold" size={big ? 18 : 15} style={{ color: p.fg, textAlign: "center" }}>
          {label}
        </Txt>
      )}
    </Pressable>
  );
}

export function Chip({ label, tone = "neutral" }: { label: string; tone?: Tone }) {
  const c = toneColors(tone);
  return (
    <View style={[styles.chip, { backgroundColor: c.bg }]}>
      <Txt size={12} weight="medium" style={{ color: c.fg }}>
        {label}
      </Txt>
    </View>
  );
}

export function Banner({ children, tone = "info" }: { children: ReactNode; tone?: Tone }) {
  const c = toneColors(tone);
  return (
    <View style={[styles.banner, { backgroundColor: c.bg }]}>
      <Txt size={14} style={{ color: c.fg }}>
        {children}
      </Txt>
    </View>
  );
}

export function Empty({ text }: { text: string }) {
  return (
    <View style={styles.empty}>
      <Txt muted style={{ textAlign: "center" }}>
        {text}
      </Txt>
    </View>
  );
}

export function Loading() {
  return (
    <View style={styles.empty}>
      <ActivityIndicator color={colors.primary} />
    </View>
  );
}

/** A tappable list row inside a card. */
export function ListRow({
  title,
  subtitle,
  right,
  onPress,
  last,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  right?: ReactNode;
  onPress?: () => void;
  last?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      style={({ pressed }) => [
        styles.row,
        !last && styles.rowBorder,
        pressed && onPress ? { backgroundColor: colors.muted } : null,
      ]}
    >
      <View style={{ flex: 1, gap: 2 }}>
        {typeof title === "string" ? <Txt weight="medium">{title}</Txt> : title}
        {typeof subtitle === "string" ? (
          <Txt muted size={13}>
            {subtitle}
          </Txt>
        ) : (
          subtitle
        )}
      </View>
      {right}
    </Pressable>
  );
}

/** Underline-style tabs, as on the web PageHeader. */
export function Tabs<K extends string>({
  value,
  onChange,
  items,
}: {
  value: K;
  onChange: (k: K) => void;
  items: { key: K; label: string; count?: number }[];
}) {
  return (
    <View style={styles.tabs}>
      {items.map((it) => {
        const on = it.key === value;
        return (
          <Pressable
            key={it.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            onPress={() => onChange(it.key)}
            style={[styles.tab, on && { borderBottomColor: colors.primary }]}
          >
            <Txt
              weight={on ? "bold" : "medium"}
              size={14}
              style={{ color: on ? colors.primary : colors.mutedForeground }}
            >
              {it.label}
              {it.count !== undefined ? ` ${it.count}` : ""}
            </Txt>
          </Pressable>
        );
      })}
    </View>
  );
}

/** A number with − and + (nights, guests, rooms). */
export function Stepper({
  label,
  value,
  onChange,
  min = 0,
  max = 99,
  testID,
}: {
  label: string;
  value: number;
  onChange: (n: number) => void;
  min?: number;
  max?: number;
  testID?: string;
}) {
  const btn = (sign: -1 | 1) => {
    const next = value + sign;
    const off = next < min || next > max;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label} ${sign > 0 ? "+" : "−"}`}
        disabled={off}
        onPress={() => onChange(next)}
        style={[styles.stepBtn, off && { opacity: 0.4 }]}
      >
        <Txt weight="bold" size={18} style={{ color: colors.primary }}>
          {sign > 0 ? "+" : "−"}
        </Txt>
      </Pressable>
    );
  };
  return (
    <View style={styles.stepper} testID={testID}>
      <Txt size={13} weight="medium" muted style={{ flex: 1 }}>
        {label}
      </Txt>
      {btn(-1)}
      <Txt weight="bold" style={{ minWidth: 28, textAlign: "center" }}>
        {value}
      </Txt>
      {btn(1)}
    </View>
  );
}

/** Pick one of a few options (sort order, payment choice, language). */
export function Segmented<K extends string>({
  value,
  onChange,
  items,
}: {
  value: K;
  onChange: (k: K) => void;
  items: { key: K; label: string }[];
}) {
  return (
    <View style={{ gap: 8 }}>
      {items.map((it) => {
        const on = it.key === value;
        return (
          <Pressable
            key={it.key}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
            onPress={() => onChange(it.key)}
            style={[
              styles.option,
              on && { borderColor: colors.primary, backgroundColor: colors.secondary },
            ]}
          >
            <View style={[styles.radio, on && { borderColor: colors.primary }]}>
              {on ? <View style={styles.radioDot} /> : null}
            </View>
            <Txt weight={on ? "bold" : "regular"} style={{ flex: 1 }}>
              {it.label}
            </Txt>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Field({ label, ...input }: TextInputProps & { label: string }) {
  const { locale } = useI18n();
  return (
    <View style={{ gap: 6 }}>
      <Txt size={13} weight="medium" muted>
        {label}
      </Txt>
      <TextInput
        placeholderTextColor={colors.mutedForeground}
        {...input}
        style={[
          styles.input,
          { fontFamily: (locale === "bn" ? fonts.bangla : fonts.latin).regular },
          input.style,
        ]}
      />
    </View>
  );
}

export const SectionLabel = ({ children }: { children: ReactNode }) => (
  <Txt
    size={13}
    weight="bold"
    muted
    style={{ textTransform: "uppercase", letterSpacing: 0.5, marginTop: 8 }}
  >
    {children}
  </Txt>
);

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.background },
  content: { padding: 16, gap: 12, paddingBottom: 40 },
  header: { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 4 },
  card: {
    backgroundColor: colors.card,
    borderRadius: radius,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: 14,
    gap: 8,
  },
  button: {
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
  },
  buttonBig: { minHeight: 64, borderRadius: radius },
  chip: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 6, alignSelf: "flex-start" },
  banner: { borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10 },
  empty: { paddingVertical: 32, alignItems: "center", justifyContent: "center" },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12, minHeight: 52 },
  rowBorder: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  tabs: {
    flexDirection: "row",
    gap: 18,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  tab: { paddingVertical: 10, borderBottomWidth: 2, borderBottomColor: "transparent" },
  stepper: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44 },
  stepBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.input,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.card,
  },
  option: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    padding: 12,
    backgroundColor: colors.card,
  },
  radio: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: colors.input,
    alignItems: "center",
    justifyContent: "center",
  },
  radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.primary },
  input: {
    minHeight: 46,
    borderWidth: 1,
    borderColor: colors.input,
    borderRadius: 10,
    paddingHorizontal: 12,
    backgroundColor: colors.card,
    color: colors.foreground,
    fontSize: 16,
  },
});
