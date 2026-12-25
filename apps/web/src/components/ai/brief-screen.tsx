import { composeBrief, type BriefCardId } from "@resovia/core/ai";
import { StatusChip, toBanglaDigits } from "@resovia/ui";
import { ArrowRight, BedDouble, LogIn, LogOut, Package, Users, Wallet } from "lucide-react";
import Link from "next/link";
import type { T } from "@/i18n";
import type { Brief } from "./types";

const ICONS: Record<BriefCardId, React.ReactNode> = {
  arrivals: <LogIn className="size-4" aria-hidden />,
  departures: <LogOut className="size-4" aria-hidden />,
  rooms: <BedDouble className="size-4" aria-hidden />,
  low_stock: <Package className="size-4" aria-hidden />,
  attendance: <Users className="size-4" aria-hidden />,
  money: <Wallet className="size-4" aria-hidden />,
};

/** The morning brief as cards, each linking to the screen where the work happens. */
export function BriefScreen({ brief, t, locale }: { brief: Brief; t: T; locale: "en" | "bn" }) {
  const cards = composeBrief(brief.numbers, locale);
  const time = brief.builtAt
    ? new Intl.DateTimeFormat(locale === "bn" ? "bn-BD" : "en-GB", {
        hour: "numeric",
        minute: "2-digit",
        timeZone: "Asia/Dhaka",
      }).format(new Date(brief.builtAt))
    : null;
  const date = locale === "bn" ? toBanglaDigits(brief.businessDate) : brief.businessDate;
  return (
    <div className="flex flex-col gap-4" data-testid="ai-brief">
      <p className="text-sm text-muted-foreground">
        {t("ai.brief.date", { date })} ·{" "}
        {time ? t("ai.brief.builtAt", { time }) : t("ai.brief.live")}
      </p>
      {cards.length === 0 ? (
        <p className="rounded-2xl border bg-card p-6 text-sm text-muted-foreground">
          {t("ai.brief.empty")}
        </p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {cards.map((c) => (
            <section
              key={c.id}
              className="flex flex-col gap-3 rounded-2xl border bg-card p-4"
              data-card={c.id}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
                  {ICONS[c.id]} {c.title}
                </span>
                <StatusChip tone={c.tone} variant="plain" dot aria-hidden />
              </div>
              <p className="text-2xl font-semibold tabular-nums">{c.value}</p>
              <ul className="flex flex-1 flex-col gap-1 text-sm">
                {c.lines.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
              <Link
                href={c.href}
                className="flex items-center gap-1 text-sm text-primary hover:underline"
              >
                {t("ai.brief.open")} <ArrowRight className="size-3" aria-hidden />
              </Link>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
