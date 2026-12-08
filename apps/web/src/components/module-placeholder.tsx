import { cheapestPlanFor, PLAN_LABELS, type ModuleDef } from "@resovia/core";
import { Button, EmptyState, PageHeader } from "@resovia/ui";
import { Hammer, LockIcon } from "lucide-react";
import Link from "next/link";
import { getT } from "@/i18n/server";
import { ModuleIcon } from "./icon";

/**
 * The placeholder every module route renders until its phase ships: the real
 * PageHeader with the module's tabs, then an empty state (or a lock notice).
 */
export async function ModulePlaceholder({
  mod,
  activeTab,
  subtitle,
  locked,
}: {
  mod: ModuleDef;
  activeTab: string;
  subtitle: string;
  locked: boolean;
}) {
  const { t, locale } = await getT();
  const plan = mod.feature ? PLAN_LABELS[cheapestPlanFor(mod.feature)][locale] : "";
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={mod.label[locale]}
        subtitle={subtitle}
        linkComponent={Link}
        tabs={
          locked
            ? []
            : mod.tabs.map((tab) => ({
                href: `${mod.href}/${tab.slug}`,
                label: tab.label[locale],
                active: tab.slug === activeTab,
              }))
        }
      />
      {locked ? (
        <EmptyState
          icon={<LockIcon />}
          title={t("placeholder.lockedTitle")}
          description={t("placeholder.lockedDescription", { module: mod.label[locale], plan })}
          action={
            <Button asChild variant="accent">
              <Link href="/billing">{t("placeholder.upgrade")}</Link>
            </Button>
          }
        />
      ) : (
        <EmptyState
          icon={mod.icon ? <ModuleIcon name={mod.icon} /> : <Hammer />}
          title={t("placeholder.title")}
          description={`${mod.description} ${t("placeholder.description")}`}
        />
      )}
    </div>
  );
}
