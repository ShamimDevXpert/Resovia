"use client";
import { hardNavigate } from "@/lib/navigation";
import { Button } from "@resovia/ui";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { Field, FormError } from "@/components/auth/field";
import { useLocale, useT } from "@/i18n/client";

export function SignUpForm() {
  const t = useT();
  const locale = useLocale();
  const next = useSearchParams().get("next");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = {
      name: String(f.get("name")),
      email: String(f.get("email") || "") || undefined,
      phone: String(f.get("phone") || "") || undefined,
      password: String(f.get("password")),
      businessName: String(f.get("businessName")),
      locale,
    };
    setLoading(true);
    setError(null);
    const res = await fetch("/api/v1/signup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => null);
    setLoading(false);
    if (!res.ok) return setError(json?.error?.message ?? "Could not create the account.");
    const after = next ?? "/onboarding/type";
    hardNavigate(
      json.otpSent
        ? `/verify-otp?phone=${encodeURIComponent(body.phone ?? "")}&next=${encodeURIComponent(after)}`
        : after,
    );
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">{t("auth.signUp")}</h1>
      <Field id="name" label={t("auth.name")} autoComplete="name" required minLength={2} />
      <Field id="businessName" label={t("auth.businessName")} required minLength={2} />
      <Field id="email" label={t("auth.email")} type="email" autoComplete="email" />
      <Field
        id="phone"
        label={t("auth.phone")}
        type="tel"
        autoComplete="tel"
        placeholder="01XXXXXXXXX"
      />
      <Field
        id="password"
        label={t("auth.password")}
        type="password"
        autoComplete="new-password"
        required
        minLength={8}
      />
      <FormError message={error} />
      <Button type="submit" disabled={loading}>
        {t("auth.signUp")}
      </Button>
      <p className="text-center text-sm text-muted-foreground">
        {t("auth.haveAccount")}{" "}
        <Link href="/sign-in" className="font-medium text-primary hover:underline">
          {t("auth.signIn")}
        </Link>
      </p>
    </form>
  );
}
