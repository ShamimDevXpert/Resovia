"use client";
import { hardNavigate } from "@/lib/navigation";
import { Button } from "@resovia/ui";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { Field, FormError } from "@/components/auth/field";
import { useT } from "@/i18n/client";
import { authClient } from "@/lib/auth-client";

const looksLikePhone = (v: string) => /^[+\d][\d\s-]{6,}$/.test(v.trim()) && !v.includes("@");
const toE164 = (v: string) => {
  const d = v.replace(/[^\d+]/g, "");
  if (/^01\d{9}$/.test(d)) return `+88${d}`;
  if (/^8801\d{9}$/.test(d)) return `+${d}`;
  return d;
};

export function SignInForm() {
  const t = useT();
  const next = useSearchParams().get("next") || "/dashboard";
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const id = String(form.get("identifier") ?? "");
    const password = String(form.get("password") ?? "");
    setLoading(true);
    setError(null);
    const res = looksLikePhone(id)
      ? await authClient.signIn.phoneNumber({ phoneNumber: toE164(id), password })
      : await authClient.signIn.email({ email: id.trim(), password });
    setLoading(false);
    if (res.error) return setError(res.error.message ?? "Could not sign in.");
    hardNavigate(next);
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">{t("auth.signIn")}</h1>
      <Field id="identifier" label={t("auth.emailOrPhone")} autoComplete="username" required />
      <Field
        id="password"
        label={t("auth.password")}
        type="password"
        autoComplete="current-password"
        required
        minLength={8}
      />
      <FormError message={error} />
      <Button type="submit" disabled={loading}>
        {t("auth.signIn")}
      </Button>
      <p className="text-center text-sm text-muted-foreground">
        {t("auth.noAccount")}{" "}
        <Link
          href={`/sign-up${next !== "/dashboard" ? `?next=${encodeURIComponent(next)}` : ""}`}
          className="font-medium text-primary hover:underline"
        >
          {t("auth.signUp")}
        </Link>
      </p>
    </form>
  );
}
