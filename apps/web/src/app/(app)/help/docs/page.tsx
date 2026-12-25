import { cheapestPlanFor, PLAN_LABELS } from "@resovia/core";
import { Button, StatusChip } from "@resovia/ui";
import { ArrowRight, Bot, FileCode2 } from "lucide-react";
import Link from "next/link";
import { DocsSearch } from "@/components/help/docs-search";
import { ModuleIcon } from "@/components/icon";
import { moduleContext } from "@/components/rooms-rates/module-frame";
import { getT } from "@/i18n/server";
import { extraGuides, publicModules } from "@/lib/module-docs";
import { getMe } from "@/lib/session";

export default async function HelpDocsPage() {
  const me = await getMe();
  const aiOn = Boolean(me?.current?.features.includes("ai"));
  const frame = await moduleContext("help", "docs", "ai:use");
  if (frame.kind === "blocked") return frame.page;
  const { ctx, header } = frame;
  const { t, locale } = await getT();
  const askAi = aiOn && ctx.can("ai:use");
  const modules = publicModules().filter((m) => m.id !== "help");
  return (
    <div className="flex flex-col gap-6">
      {header}
      <section className="grid gap-4 lg:grid-cols-[1fr_20rem]">
        <div className="flex flex-col gap-3 rounded-2xl border bg-card p-5">
          <h2 className="text-lg font-semibold">{t("helpDocs.title")}</h2>
          <p className="text-sm text-muted-foreground">{t("helpDocs.subtitle")}</p>
          <DocsSearch />
        </div>
        <aside className="flex flex-col gap-3 rounded-2xl border bg-card p-5">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <FileCode2 className="size-4 text-primary" aria-hidden /> {t("helpDocs.forAi")}
          </h2>
          <a href="/llms.txt" className="text-sm text-primary hover:underline">
            {t("helpDocs.llms")}
          </a>
          <a href="/llms-full.txt" className="text-sm text-primary hover:underline">
            {t("helpDocs.llmsFull")}
          </a>
          {askAi && (
            <Button asChild variant="accent" size="sm" className="mt-auto w-fit">
              <Link href="/ai/ask">
                <Bot className="size-4" aria-hidden /> {t("helpDocs.askAi")}
              </Link>
            </Button>
          )}
        </aside>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          {t("helpDocs.modules")}
        </h2>
        <div
          className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
          data-testid="docs-modules"
        >
          {modules.map((m) => (
            <a
              key={m.id}
              href={`/docs/modules/${m.id}.md`}
              target="_blank"
              rel="noreferrer"
              className="group flex flex-col gap-2 rounded-2xl border bg-card p-4 hover:border-primary"
            >
              <span className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 font-medium">
                  <ModuleIcon name={m.icon} className="size-4 text-primary" /> {m.label[locale]}
                </span>
                <ArrowRight
                  className="size-4 text-muted-foreground group-hover:text-primary"
                  aria-hidden
                />
              </span>
              <span className="line-clamp-2 text-sm text-muted-foreground">{m.description}</span>
              <StatusChip
                tone={m.feature && cheapestPlanFor(m.feature) !== "starter" ? "accent" : "neutral"}
                className="w-fit"
              >
                {m.feature
                  ? cheapestPlanFor(m.feature) === "starter"
                    ? t("helpDocs.everyPlan")
                    : t("helpDocs.fromPlan", {
                        plan: PLAN_LABELS[cheapestPlanFor(m.feature)][locale],
                      })
                  : t("helpDocs.everyPlan")}
              </StatusChip>
            </a>
          ))}
        </div>
      </section>

      {extraGuides().length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            {t("helpDocs.more")}
          </h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {extraGuides().map((d) => (
              <a
                key={d.id}
                href={`/docs/modules/${d.id}.md`}
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-between gap-2 rounded-2xl border bg-card p-4 font-medium hover:border-primary"
              >
                {d.markdown.match(/^# (.+)$/m)?.[1] ?? d.id}
                <ArrowRight className="size-4 text-muted-foreground" aria-hidden />
              </a>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
