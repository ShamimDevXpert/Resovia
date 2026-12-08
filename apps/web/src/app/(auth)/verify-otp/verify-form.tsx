"use client";
import { Button } from "@resovia/ui";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Field, FormError } from "@/components/auth/field";
import { useT } from "@/i18n/client";
import { authClient } from "@/lib/auth-client";

export function VerifyForm() {
  const t = useT();
  const router = useRouter();
  const params = useSearchParams();
  const raw = params.get("phone") ?? "";
  const phone = /^01\d{9}$/.test(raw) ? `+88${raw}` : raw;
  const next = params.get("next") ?? "/onboarding/type";
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get("code"));
    setLoading(true);
    const res = await authClient.phoneNumber.verify({ phoneNumber: phone, code });
    setLoading(false);
    if (res.error) return setError(res.error.message ?? "Wrong code.");
    router.push(next);
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">{t("auth.verifyTitle")}</h1>
      <p className="text-sm text-muted-foreground">{t("auth.verifyDescription", { phone })}</p>
      <Field
        id="code"
        label={t("auth.code")}
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="\d{6}"
        maxLength={6}
        required
      />
      <FormError message={error} />
      <Button type="submit" disabled={loading}>
        {t("auth.verify")}
      </Button>
      <div className="flex justify-between text-sm">
        <button
          type="button"
          className="text-primary hover:underline"
          onClick={() => authClient.phoneNumber.sendOtp({ phoneNumber: phone })}
        >
          {t("auth.resend")}
        </button>
        <button
          type="button"
          className="text-muted-foreground hover:underline"
          onClick={() => router.push(next)}
        >
          {t("auth.skip")}
        </button>
      </div>
    </form>
  );
}
