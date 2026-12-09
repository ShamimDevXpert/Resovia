import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { BackButton } from "../components/back";
import { Banner, Button, Card, Field, Screen, Txt } from "../components/ui";
import { ApiError, NetworkError } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useSession } from "../lib/session";
import { continueTo, type Next } from "../lib/next";

/** A Resovia guest account: name, email or mobile, password. */
export default function SignUp() {
  const params = useLocalSearchParams<Next>();
  const { signUp } = useSession();
  const { t, locale } = useI18n();
  const [name, setName] = useState("");
  const [id, setId] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await signUp({ name, id, password, locale });
      continueTo(params);
    } catch (err) {
      setError(
        err instanceof NetworkError
          ? t("common.offline")
          : err instanceof ApiError
            ? err.message
            : t("common.error"),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen title={t("auth.signUpTitle")} left={<BackButton />}>
      <Card>
        <Field label={t("auth.name")} value={name} onChangeText={setName} autoComplete="name" />
        <Field
          label={t("auth.id")}
          value={id}
          onChangeText={setId}
          autoCapitalize="none"
          keyboardType="email-address"
        />
        <Field
          label={t("auth.password")}
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          autoComplete="new-password"
        />
        <Txt muted size={12}>
          {t("auth.passwordHint")}
        </Txt>
        {error ? <Banner tone="danger">{error}</Banner> : null}
        <Button
          label={t("auth.signUp")}
          loading={busy}
          disabled={!name.trim() || !id.trim() || password.length < 8}
          onPress={() => void submit()}
        />
        <Button
          variant="ghost"
          label={t("auth.haveAccount")}
          onPress={() => router.replace({ pathname: "/sign-in", params })}
        />
      </Card>
    </Screen>
  );
}
