"use client";
import { Button, Input, Label } from "@resovia/ui";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import * as React from "react";
import { useLocale, useT } from "@/i18n/client";
import { authClient } from "@/lib/auth-client";

const toE164 = (v: string) => {
  const d = v.replace(/[^\d+]/g, "");
  if (/^01[3-9]\d{8}$/.test(d)) return `+88${d}`;
  if (/^8801[3-9]\d{8}$/.test(d)) return `+${d}`;
  return d;
};

/** Only same-site paths are followed after sign-in. */
const safeNext = (v: string | null) =>
  v && v.startsWith("/") && !v.startsWith("//") ? v : "/stays/trips";

export function GuestSignIn() {
  const t = useT();
  const router = useRouter();
  const next = safeNext(useSearchParams().get("next"));
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  return (
    <form
      className="grid gap-4"
      data-testid="guest-sign-in"
      action={async (form) => {
        setBusy(true);
        setError(null);
        const id = String(form.get("id") ?? "").trim();
        const password = String(form.get("password") ?? "");
        const res = id.includes("@")
          ? await authClient.signIn.email({ email: id, password })
          : await authClient.signIn.phoneNumber({ phoneNumber: toE164(id), password });
        setBusy(false);
        if (res.error) {
          setError(t("stays.auth.failed"));
          return;
        }
        router.push(next);
        router.refresh();
      }}
    >
      <h1 className="text-xl font-semibold">{t("stays.auth.signInTitle")}</h1>
      <div className="grid gap-1.5">
        <Label htmlFor="id">{t("stays.auth.id")}</Label>
        <Input id="id" name="id" autoComplete="username" required />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="password">{t("stays.auth.password")}</Label>
        <Input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
        />
      </div>
      {error ? (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
      <Button type="submit" disabled={busy}>
        {t("stays.signIn")}
      </Button>
      <p className="text-center text-sm text-muted-foreground">
        {t("stays.auth.noAccount")}{" "}
        <Link
          className="text-primary hover:underline"
          href={`/stays/sign-up?next=${encodeURIComponent(next)}`}
        >
          {t("stays.signUp")}
        </Link>
      </p>
    </form>
  );
}

export function GuestSignUp() {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const next = safeNext(useSearchParams().get("next"));
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  return (
    <form
      className="grid gap-4"
      data-testid="guest-sign-up"
      action={async (form) => {
        setBusy(true);
        setError(null);
        const email = String(form.get("email") ?? "").trim();
        const res = await fetch("/api/v1/guest/signup", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            name: String(form.get("name") ?? "").trim(),
            phone: String(form.get("phone") ?? "").trim(),
            email: email || undefined,
            password: String(form.get("password") ?? ""),
            locale,
          }),
        }).catch(() => null);
        setBusy(false);
        if (!res?.ok) {
          const j = (await res?.json().catch(() => null)) as {
            error?: { message?: string };
          } | null;
          setError(j?.error?.message ?? t("stays.failed"));
          return;
        }
        router.push(next);
        router.refresh();
      }}
    >
      <div>
        <h1 className="text-xl font-semibold">{t("stays.auth.signUpTitle")}</h1>
        <p className="text-sm text-muted-foreground">{t("stays.auth.signUpText")}</p>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="name">{t("stays.auth.name")}</Label>
        <Input id="name" name="name" autoComplete="name" required minLength={2} />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="phone">{t("stays.auth.phone")}</Label>
        <Input
          id="phone"
          name="phone"
          type="tel"
          autoComplete="tel"
          required
          placeholder="01XXXXXXXXX"
        />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="email">{t("stays.auth.email")}</Label>
        <Input id="email" name="email" type="email" autoComplete="email" />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="password">{t("stays.auth.password")}</Label>
        <Input
          id="password"
          name="password"
          type="password"
          autoComplete="new-password"
          required
          minLength={8}
        />
        <p className="text-xs text-muted-foreground">{t("stays.auth.passwordHint")}</p>
      </div>
      {error ? (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
      <Button type="submit" disabled={busy}>
        {t("stays.signUp")}
      </Button>
      <p className="text-center text-sm text-muted-foreground">
        {t("stays.auth.haveAccount")}{" "}
        <Link
          className="text-primary hover:underline"
          href={`/stays/sign-in?next=${encodeURIComponent(next)}`}
        >
          {t("stays.signIn")}
        </Link>
      </p>
    </form>
  );
}
