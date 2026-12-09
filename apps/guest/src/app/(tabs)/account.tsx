import { router } from "expo-router";
import { useEffect, useState } from "react";
import {
  Banner,
  Button,
  Card,
  Empty,
  Field,
  Screen,
  Segmented,
  SectionLabel,
  Txt,
} from "../../components/ui";
import { ApiError } from "../../lib/api";
import { API_URL, APP_VERSION } from "../../lib/config";
import { useI18n, type Locale } from "../../lib/i18n";
import { useSession } from "../../lib/session";
import type { Account as AccountT } from "../../lib/types";

/** Name, mobile, email and language. A mobile number is needed before booking. */
export default function Account() {
  const { status, account, api, setAccount, signOut } = useSession();
  const { t, locale, setLocale } = useI18n();
  const [name, setName] = useState(account?.fullName ?? "");
  const [phone, setPhone] = useState(account?.phone ?? "");
  const [email, setEmail] = useState(account?.email ?? "");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: "success" | "danger"; text: string } | null>(null);

  useEffect(() => {
    setName(account?.fullName ?? "");
    setPhone(account?.phone ?? "");
    setEmail(account?.email ?? "");
  }, [account]);

  const changeLocale = (l: Locale) => {
    setLocale(l);
    if (status === "signedIn") void api.patch("/guest/me", { locale: l }).catch(() => undefined);
  };

  const save = async () => {
    setBusy(true);
    setNote(null);
    try {
      const next = await api.patch<AccountT>("/guest/me", {
        fullName: name.trim(),
        phone: phone.trim() || null,
        email: email.trim() || null,
      });
      setAccount(next);
      setNote({ tone: "success", text: t("common.saved") });
    } catch (err) {
      setNote({ tone: "danger", text: err instanceof ApiError ? err.message : t("common.error") });
    } finally {
      setBusy(false);
    }
  };

  const language = (
    <>
      <SectionLabel>{t("account.language")}</SectionLabel>
      <Segmented<Locale>
        value={locale}
        onChange={changeLocale}
        items={[
          { key: "bn", label: "বাংলা" },
          { key: "en", label: "English" },
        ]}
      />
    </>
  );
  const footer = (
    <>
      <Txt muted size={12}>
        {t("account.server", { url: API_URL })}
      </Txt>
      <Txt muted size={12}>
        {t("account.version", { version: APP_VERSION })}
      </Txt>
    </>
  );

  if (status !== "signedIn") {
    return (
      <Screen title={t("account.title")}>
        <Empty text={t("account.signedOut")} />
        <Button label={t("auth.signIn")} onPress={() => router.push("/sign-in")} />
        <Button
          variant="secondary"
          label={t("auth.signUp")}
          onPress={() => router.push("/sign-up")}
        />
        {language}
        {footer}
      </Screen>
    );
  }

  return (
    <Screen title={t("account.title")} subtitle={account?.fullName}>
      {!account?.phone ? <Banner tone="warning">{t("account.phoneNeeded")}</Banner> : null}
      <Card>
        <Field label={t("account.name")} value={name} onChangeText={setName} />
        <Field
          label={t("account.phone")}
          value={phone}
          onChangeText={setPhone}
          keyboardType="phone-pad"
        />
        <Field
          label={t("account.email")}
          value={email}
          onChangeText={setEmail}
          autoCapitalize="none"
          keyboardType="email-address"
        />
        {note ? <Banner tone={note.tone}>{note.text}</Banner> : null}
        <Button
          label={t("common.save")}
          loading={busy}
          disabled={!name.trim()}
          onPress={() => void save()}
        />
      </Card>
      {language}
      <Button variant="secondary" label={t("account.signOut")} onPress={() => void signOut()} />
      {footer}
    </Screen>
  );
}
