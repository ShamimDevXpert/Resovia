"use client";
import { useRouter } from "next/navigation";
import * as React from "react";
import { useLocale } from "@/i18n/client";
import { setLocale } from "@/lib/actions";

/** English ⇄ Bangla for guests; stored in the same cookie as the app's. */
export function LangSwitch({ className }: { className?: string }) {
  const locale = useLocale();
  const router = useRouter();
  const [pending, start] = React.useTransition();
  const next = locale === "bn" ? "en" : "bn";
  return (
    <button
      type="button"
      disabled={pending}
      lang={next}
      className={className}
      onClick={() =>
        start(async () => {
          await setLocale(next);
          router.refresh();
        })
      }
    >
      {next === "bn" ? "বাংলা" : "English"}
    </button>
  );
}
