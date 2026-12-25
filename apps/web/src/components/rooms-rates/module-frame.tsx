import "server-only";
import { cheapestPlanFor, findModule, PLAN_LABELS, type Permission } from "@resovia/core";
import { Button, EmptyState, PageHeader } from "@resovia/ui";
import { LockIcon } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getT } from "@/i18n/server";
import { apiFetch } from "@/lib/api-server";
import { currentProperty, getMe, type MeProperty } from "@/lib/session";

export type ModuleContext = {
  property: MeProperty;
  /** The signed-in user's id. */
  userId: string;
  canWrite: boolean;
  /** True when the member's role grants `permission` (owners hold "*"). */
  can: (permission: Permission) => boolean;
  locale: "en" | "bn";
  /** The plan's modules for this business. */
  features: readonly string[];
  /** GET a path under /properties/:propertyId. Throws on a non-200. */
  load: <T>(path: string) => Promise<T>;
};

/**
 * Shared frame for the Rooms, Rates, Cashbox and Housekeeping screens: header with the module's tabs,
 * plan lock, read-only notice, and a loader bound to the current property.
 */
export async function moduleContext(
  moduleId:
    | "rooms"
    | "rates"
    | "payments"
    | "cashbox"
    | "housekeeping"
    | "restaurant"
    | "dashboard"
    | "reports"
    | "guests"
    | "communication"
    | "website"
    | "inventory"
    | "expenses"
    | "services"
    | "meals"
    | "finance"
    | "ai"
    | "help",
  tab: string,
  writePermission: Permission,
  /** Replaces the module name and property line in the header (the dashboard greets the user). */
  heading?: { title?: React.ReactNode; subtitle?: React.ReactNode; actions?: React.ReactNode },
): Promise<
  | { kind: "ready"; ctx: ModuleContext; header: React.ReactNode }
  | { kind: "blocked"; page: React.ReactNode }
> {
  const mod = findModule(moduleId);
  const me = await getMe();
  if (!mod || !me?.current) notFound();
  const { t, locale } = await getT();
  const property = await currentProperty(me);
  const locked = mod.feature !== null && !me.current.features.includes(mod.feature);
  const header = (
    <PageHeader
      title={heading?.title ?? mod.label[locale]}
      subtitle={heading?.subtitle ?? property?.name ?? me.current.tenantName}
      actions={heading?.actions}
      linkComponent={Link}
      tabs={
        locked
          ? []
          : mod.tabs.map((x) => ({
              href: `${mod.href}/${x.slug}`,
              label: x.label[locale],
              active: x.slug === tab,
            }))
      }
    />
  );
  if (locked || !property) {
    const plan = mod.feature ? PLAN_LABELS[cheapestPlanFor(mod.feature)][locale] : "";
    return {
      kind: "blocked",
      page: (
        <div className="flex flex-col gap-6">
          {header}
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
  const perms = me.current.permissions;
  const base = `/properties/${property.id}`;
  return {
    kind: "ready",
    header,
    ctx: {
      property,
      userId: me.user.id,
      locale,
      features: me.current.features,
      canWrite: perms.includes("*") || perms.includes(writePermission),
      can: (permission) => perms.includes("*") || perms.includes(permission),
      load: async <T,>(path: string) => {
        const { status, data } = await apiFetch<T>(`${base}${path}`);
        if (status === 403) notFound();
        if (status !== 200) throw new Error(`GET ${path} failed with ${status}`);
        return data;
      },
    },
  };
}
