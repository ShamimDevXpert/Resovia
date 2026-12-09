"use client";
import { CheckCircle2Icon } from "lucide-react";
import * as React from "react";
import { fmtDate } from "@/components/comms/shared";
import { useLocale, useT } from "@/i18n/client";
import { LangSwitch } from "./lang-switch";

export type ReviewFormData = {
  propertyName: string;
  guestFirstName: string;
  checkIn: string;
  checkOut: string;
  submitted: boolean;
  rating: number | null;
  comment: string | null;
  open: boolean;
};

/** One review per stay: 1-5 stars and an optional comment. */
export function ReviewForm({ token, data }: { token: string; data: ReviewFormData }) {
  const t = useT();
  const locale = useLocale();
  const [rating, setRating] = React.useState(data.rating ?? 0);
  const [comment, setComment] = React.useState("");
  const [done, setDone] = React.useState(data.submitted);
  const [error, setError] = React.useState<string | null>(null);
  const [sending, setSending] = React.useState(false);

  const submit = async () => {
    setSending(true);
    setError(null);
    const res = await fetch(`/api/v1/public/review/${token}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rating, comment: comment.trim() || null }),
    }).catch(() => null);
    setSending(false);
    if (!res?.ok) {
      const j = (await res?.json().catch(() => null)) as { error?: { message?: string } } | null;
      setError(j?.error?.message ?? t("review.failed"));
      return;
    }
    setDone(true);
  };

  return (
    <div className="min-h-dvh bg-muted/40">
      <header className="border-b bg-card">
        <div className="mx-auto flex h-14 max-w-xl items-center justify-between px-4">
          <span className="font-semibold">{data.propertyName}</span>
          <LangSwitch className="text-sm text-muted-foreground hover:underline" />
        </div>
      </header>
      <main className="mx-auto max-w-xl px-4 py-10">
        {done ? (
          <div className="flex flex-col items-center gap-3 text-center" data-testid="review-done">
            <CheckCircle2Icon className="size-12 text-success" />
            <h1 className="text-2xl font-semibold">
              {t("review.thanks", { name: data.guestFirstName })}
            </h1>
            <p className="text-muted-foreground">{t("review.thanksText")}</p>
          </div>
        ) : !data.open ? (
          <p className="text-center text-muted-foreground">{t("review.notYet")}</p>
        ) : (
          <form
            className="flex flex-col gap-5 rounded-xl border bg-card p-6"
            onSubmit={(e) => {
              e.preventDefault();
              if (rating > 0) void submit();
            }}
          >
            <div>
              <h1 className="text-xl font-semibold">
                {t("review.title", { name: data.guestFirstName })}
              </h1>
              <p className="text-sm text-muted-foreground">
                {t("review.stay", {
                  from: fmtDate(data.checkIn, locale),
                  to: fmtDate(data.checkOut, locale),
                })}
              </p>
            </div>
            <fieldset>
              <legend className="mb-2 text-sm font-medium">{t("review.rating")}</legend>
              <div className="flex gap-1" role="radiogroup">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    role="radio"
                    aria-checked={rating === n}
                    aria-label={t("review.stars", { n })}
                    onClick={() => setRating(n)}
                    className={`text-4xl leading-none transition-colors ${n <= rating ? "text-accent" : "text-muted-foreground/30"}`}
                  >
                    ★
                  </button>
                ))}
              </div>
            </fieldset>
            <label className="flex flex-col gap-1.5 text-sm font-medium">
              {t("review.comment")}
              <textarea
                rows={5}
                maxLength={2000}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                className="rounded-lg border bg-card px-3 py-2 font-normal outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40"
              />
            </label>
            {error && <p className="text-sm text-danger">{error}</p>}
            <button
              type="submit"
              disabled={rating === 0 || sending}
              className="rounded-lg bg-primary px-4 py-2.5 font-medium text-primary-foreground disabled:opacity-50"
            >
              {sending ? t("forms.saving") : t("review.submit")}
            </button>
          </form>
        )}
      </main>
    </div>
  );
}
