import "server-only";
import { cheapestPlanFor, findModule, PLAN_LABELS } from "@resovia/core";
import { Button, EmptyState, PageHeader } from "@resovia/ui";
import { LockIcon, PlusIcon } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { MessageKey } from "@/i18n";
import { getT } from "@/i18n/server";
import { apiFetch } from "@/lib/api-server";
import { currentProperty, getMe, type MeProperty } from "@/lib/session";
import { ModeToggle } from "./mode-toggle";
import { StaffTabs } from "./tabs";
import type { ModeState, StaffAbilities } from "./types";

export type StaffTab =
  "overview" | "people" | "attendance" | "schedule" | "leave" | "payroll" | "departments" | "roles";

/** Tabs that need Full HR. */
const FULL_ONLY: StaffTab[] = ["schedule", "leave", "payroll"];

export type StaffContext = {
  property: MeProperty;
  abilities: StaffAbilities;
  mode: ModeState;
  locale: "en" | "bn";
  /** GET a path under /properties/:propertyId/staff. Throws on a non-200. */
  load: <T>(path: string) => Promise<T>;
};

/**
 * Team & HR frame: title, Easy / Full HR switch, one primary action, and the
 * Overview · People · Attendance · Schedule · More tabs. Returns a finished
 * page when the plan locks the module or the tab needs Full HR.
 */
export async function staffContext(
  tab: StaffTab,
): Promise<
  | { kind: "ready"; ctx: StaffContext; header: React.ReactNode }
  | { kind: "blocked"; page: React.ReactNode }
> {
  const mod = findModule("staff");
  const me = await getMe();
  if (!mod || !me?.current) notFound();
  const { t, locale } = await getT();
  const property = await currentProperty(me);
  const locked = !me.current.features.includes("staff");
  const perms = me.current.permissions;
  const can = (p: string) => perms.includes("*") || perms.includes(p);
  if (!can("staff:read") && !locked) notFound();

  const simpleHeader = (
    <PageHeader title={mod.label[locale]} subtitle={property?.name ?? me.current.tenantName} />
  );
  if (locked || !property) {
    const plan = PLAN_LABELS[cheapestPlanFor("staff")][locale];
    return {
      kind: "blocked",
      page: (
        <div className="flex flex-col gap-6">
          {simpleHeader}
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
            <EmptyState title={t("forms.noProperty")} />
          )}
        </div>
      ),
    };
  }

  const base = `/properties/${property.id}/staff`;
  const load = async <T,>(path: string) => {
    const { status, data } = await apiFetch<T>(`${base}${path}`);
    if (status === 403) notFound();
    if (status !== 200) throw new Error(`GET ${path} failed with ${status}`);
    return data;
  };
  const mode = await load<ModeState>("/mode");
  const abilities: StaffAbilities = {
    userId: me.user.id,
    canWrite: can("staff:write"),
    canApprove: can("staff:approve"),
    canPayroll: can("staff:payroll"),
    canChangeRoles: can("members:invite"),
  };
  const pending = mode.pending.corrections + mode.pending.leave;
  const header = (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={mod.label[locale]}
        subtitle={property.name}
        actions={
          <>
            <ModeToggle
              propertyId={property.id}
              mode={mode.mode}
              canSwitch={abilities.canApprove}
              inPlan={mode.fullHrInPlan}
              plan={PLAN_LABELS[mode.fullHrPlan][locale]}
            />
            {abilities.canWrite && tab !== "attendance" && (
              <Button asChild>
                <Link href="/staff/attendance">
                  <PlusIcon /> {t("staff.markAttendance")}
                </Link>
              </Button>
            )}
          </>
        }
      />
      <StaffTabs
        active={tab}
        tabs={mod.tabs.map((x) => ({
          slug: x.slug,
          label: x.label[locale],
          count:
            x.slug === "attendance" && mode.pending.corrections > 0
              ? mode.pending.corrections
              : x.slug === "leave" && mode.pending.leave > 0
                ? mode.pending.leave
                : undefined,
        }))}
        moreLabel={t("staff.tabs.more")}
        moreCount={pending}
      />
    </div>
  );

  if (FULL_ONLY.includes(tab) && mode.mode !== "full") {
    return {
      kind: "blocked",
      page: (
        <div className="flex flex-col gap-6">
          {header}
          <EmptyState
            icon={<LockIcon />}
            title={t("staff.mode.fullOnlyTitle")}
            description={t("staff.mode.fullOnlyText")}
            action={
              mode.fullHrInPlan ? (
                abilities.canApprove ? (
                  <ModeToggle
                    propertyId={property.id}
                    mode={mode.mode}
                    canSwitch
                    inPlan
                    plan=""
                    asButton
                  />
                ) : (
                  <p className="text-sm text-muted-foreground">{t("staff.mode.onlyApprovers")}</p>
                )
              ) : (
                <Button asChild variant="accent">
                  <Link href="/billing">
                    {t("staff.mode.upgrade")} ·{" "}
                    {t("staff.mode.lockedHint", {
                      plan: PLAN_LABELS[mode.fullHrPlan][locale],
                    })}
                  </Link>
                </Button>
              )
            }
          />
        </div>
      ),
    };
  }

  return { kind: "ready", header, ctx: { property, abilities, mode, locale, load } };
}

export const tabTitleKey = (tab: StaffTab) => `staff.tabs.${tab}` as MessageKey;
