import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { BackButton } from "../components/back";
import { Banner, Button, Card, Field, Screen } from "../components/ui";
import { ApiError, NetworkError } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { continueTo, type Next } from "../lib/next";
import { useSession } from "../lib/session";

export default function SignIn() {
  const params = useLocalSearchParams<Next>();
  const { signIn } = useSession();
  const { t } = useI18n();
  const [id, setId] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await signIn({ id, password });
      continueTo(params);
    } catch (err) {
      setError(
        err instanceof NetworkError
          ? t("common.offline")
          : err instanceof ApiError && err.status >= 500
            ? err.message
            : t("auth.failed"),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen title={t("auth.signInTitle")} left={<BackButton />}>
      <Card>
        <Field
          label={t("auth.id")}
          value={id}
          onChangeText={setId}
          autoCapitalize="none"
          autoComplete="username"
          keyboardType="email-address"
        />
        <Field
          label={t("auth.password")}
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          autoComplete="current-password"
          onSubmitEditing={() => void submit()}
        />
        {error ? <Banner tone="danger">{error}</Banner> : null}
        <Button
          label={t("auth.signIn")}
          loading={busy}
          disabled={!id || !password}
          onPress={() => void submit()}
        />
        <Button
          variant="ghost"
          label={t("auth.noAccount")}
          onPress={() => router.replace({ pathname: "/sign-up", params })}
        />
      </Card>
    </Screen>
  );
}
