import { Redirect } from "expo-router";
import { useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Banner, Button, Field, Gap, Txt } from "../components/ui";
import { ApiError, NetworkError } from "../lib/api";
import { API_URL } from "../lib/config";
import { useI18n } from "../lib/i18n";
import { useSession } from "../lib/session";
import { colors, radius } from "../lib/theme";

const looksLikePhone = (s: string) => /^[+\d][\d\s-]{6,}$/.test(s.trim());

export default function SignIn() {
  const { status, signIn } = useSession();
  const { t, locale, setLocale } = useI18n();
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (status === "ready") return <Redirect href="/" />;

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await signIn(
        looksLikePhone(login)
          ? { kind: "phone", phone: login, password }
          : { kind: "email", email: login, password },
      );
    } catch (err) {
      setError(
        err instanceof NetworkError
          ? t("common.offline")
          : err instanceof ApiError && (err.status === 401 || err.status === 400)
            ? t("auth.failed")
            : err instanceof Error
              ? err.message
              : t("common.error"),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={styles.page}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={styles.center}
      >
        <View style={styles.brand}>
          <View style={styles.mark}>
            <Txt weight="bold" size={26} style={{ color: colors.primaryForeground }}>
              R
            </Txt>
          </View>
          <Txt weight="bold" size={24}>
            {t("app.name")}
          </Txt>
          <Txt muted size={13}>
            {t("app.tagline")}
          </Txt>
        </View>
        <View style={styles.card}>
          <Txt weight="bold" size={18}>
            {t("auth.title")}
          </Txt>
          <Txt muted size={14}>
            {t("auth.subtitle")}
          </Txt>
          <Gap h={4} />
          <Field
            label={t("auth.emailOrPhone")}
            value={login}
            onChangeText={setLogin}
            autoCapitalize="none"
            autoComplete="username"
            keyboardType="email-address"
            textContentType="username"
          />
          <Field
            label={t("auth.password")}
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoComplete="current-password"
            textContentType="password"
            onSubmitEditing={submit}
          />
          {error ? <Banner tone="danger">{error}</Banner> : null}
          <Button
            label={t("auth.submit")}
            onPress={submit}
            loading={busy}
            disabled={!login || !password}
          />
        </View>
        <Pressable onPress={() => setLocale(locale === "bn" ? "en" : "bn")} style={{ padding: 12 }}>
          <Txt weight="medium" style={{ color: colors.primary }}>
            {locale === "bn" ? "English" : "বাংলা"}
          </Txt>
        </Pressable>
        <Txt muted size={12}>
          {t("auth.server", { url: API_URL })}
        </Txt>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.background },
  center: { flex: 1, justifyContent: "center", padding: 20, gap: 16, alignItems: "stretch" },
  brand: { alignItems: "center", gap: 6 },
  mark: {
    width: 56,
    height: 56,
    borderRadius: 16,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  card: {
    backgroundColor: colors.card,
    borderRadius: radius,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: 18,
    gap: 12,
  },
});
