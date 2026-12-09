"use client";
import { Button, Card, StatStrip, StatusChip } from "@resovia/ui";
import { GlobeIcon, MessageSquareReplyIcon } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import { useT } from "@/i18n/client";
import { Field, FormDialog, text } from "../rooms-rates/form";
import { FilterPills, Stars, TextArea, useFormat, useSend, commsError } from "./shared";
import type { ReviewRow, ReviewsData } from "./types";

const FILTERS = ["all", "unanswered", "published", "low"] as const;

/** Reviews tab: average, star breakdown, and each review with reply and publish. */
export function ReviewsScreen({
  propertyId,
  data,
  filter,
  canWrite,
}: {
  propertyId: string;
  data: ReviewsData;
  filter: string;
  canWrite: boolean;
}) {
  const t = useT();
  const f = useFormat();
  const { send, pending } = useSend(propertyId);
  const [replying, setReplying] = React.useState<ReviewRow | null>(null);
  const { summary } = data;
  const max = Math.max(1, ...summary.histogram);

  return (
    <div className="flex flex-col gap-5">
      <StatStrip
        items={[
          {
            label: t("reviews.average"),
            value: summary.average === null ? "–" : summary.average.toFixed(1),
          },
          { label: t("reviews.count"), value: String(summary.count) },
          { label: t("reviews.awaiting"), value: String(data.awaiting) },
        ]}
      />
      <div className="grid gap-5 lg:grid-cols-[18rem_1fr]">
        <Card className="h-fit p-5">
          <h2 className="mb-3 text-sm font-semibold">{t("reviews.breakdown")}</h2>
          <ul className="flex flex-col gap-2">
            {[5, 4, 3, 2, 1].map((star) => {
              const n = summary.histogram[star - 1] ?? 0;
              return (
                <li key={star} className="flex items-center gap-2 text-sm">
                  <span className="w-6 tabular text-muted-foreground">{star}★</span>
                  <span className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                    <span
                      className="block h-full rounded-full bg-accent"
                      style={{ width: `${(n / max) * 100}%` }}
                    />
                  </span>
                  <span className="w-6 text-right tabular">{n}</span>
                </li>
              );
            })}
          </ul>
          <p className="mt-4 text-xs text-muted-foreground">{t("reviews.howItWorks")}</p>
        </Card>
        <div className="flex flex-col gap-4">
          <FilterPills
            active={filter}
            hrefFor={(v) => `/guests/reviews?filter=${v}`}
            options={FILTERS.map((v) => ({ value: v, label: t(`reviews.filter.${v}`) }))}
          />
          {data.items.length === 0 ? (
            <Card className="p-8 text-center text-sm text-muted-foreground">
              {t("guestsChat.noReviews")}
            </Card>
          ) : (
            data.items.map((r) => (
              <Card key={r.id} className="flex flex-col gap-3 p-5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <Link
                      href={`/guests/profile/${r.guestId}`}
                      className="font-medium hover:underline"
                    >
                      {r.guestName}
                    </Link>
                    <div className="text-xs text-muted-foreground">
                      {r.bookingCode} · {f.date(r.submittedAt.slice(0, 10))}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Stars rating={r.rating} />
                    {r.isPublished && (
                      <StatusChip tone="success">{t("guestsChat.onWebsite")}</StatusChip>
                    )}
                  </div>
                </div>
                {r.comment ? (
                  <p className="text-sm whitespace-pre-line">{r.comment}</p>
                ) : (
                  <p className="text-sm text-muted-foreground italic">{t("reviews.noComment")}</p>
                )}
                {r.reply && (
                  <div className="rounded-lg border-l-2 border-primary bg-muted/50 px-3 py-2 text-sm">
                    <div className="mb-1 text-xs font-medium text-muted-foreground">
                      {t("reviews.yourReply")}
                    </div>
                    <p className="whitespace-pre-line">{r.reply}</p>
                  </div>
                )}
                {canWrite && (
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" onClick={() => setReplying(r)}>
                      <MessageSquareReplyIcon />
                      {r.reply ? t("reviews.editReply") : t("reviews.reply")}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={pending}
                      onClick={() =>
                        send(
                          "POST",
                          `/reviews/${r.id}/publish`,
                          { published: !r.isPublished },
                          {
                            success: r.isPublished
                              ? t("reviews.unpublished")
                              : t("reviews.published"),
                          },
                        )
                      }
                    >
                      <GlobeIcon />
                      {r.isPublished ? t("reviews.unpublish") : t("reviews.publish")}
                    </Button>
                  </div>
                )}
              </Card>
            ))
          )}
        </div>
      </div>
      <FormDialog
        open={replying !== null}
        onOpenChange={(o) => !o && setReplying(null)}
        title={t("reviews.replyTitle", { name: replying?.guestName ?? "" })}
        description={t("reviews.replyHint")}
        onSubmit={async (form) => {
          if (!replying) return null;
          const res = await send(
            "POST",
            `/reviews/${replying.id}/reply`,
            {
              reply: text(form, "reply"),
            },
            { quiet: true, success: t("guestsChat.saved") },
          );
          return res.ok ? null : commsError(t, res);
        }}
      >
        <Field label={t("reviews.yourReply")}>
          <TextArea name="reply" rows={5} maxLength={2000} defaultValue={replying?.reply ?? ""} />
        </Field>
      </FormDialog>
    </div>
  );
}
