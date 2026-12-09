import { AccountBanners } from "@/components/billing/account-banners";
import { getLocale } from "@/i18n/server";
import { currentProperty, type Me } from "@/lib/session";
import { buildNav } from "./nav";
import { Sidebar } from "./sidebar";
import { Topbar } from "./topbar";

export async function AppShell({
  me,
  children,
}: {
  me: Me & { current: NonNullable<Me["current"]> };
  children: React.ReactNode;
}) {
  const locale = await getLocale();
  const groups = buildNav({
    locale,
    features: me.current.features,
    isPlatformAdmin: me.user.isPlatformAdmin,
  });
  const property = await currentProperty(me);
  return (
    <div className="flex min-h-dvh">
      <Sidebar groups={groups} />
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar
          groups={groups}
          user={me.user}
          role={me.current.role}
          tenants={me.memberships}
          currentTenantId={me.current.tenantId}
          properties={me.current.properties.map((p) => ({ id: p.id, name: p.name }))}
          currentPropertyId={property?.id ?? null}
        />
        <AccountBanners
          tenantId={me.current.tenantId}
          tenantName={me.current.tenantName}
          billing={me.current.billing}
          impersonation={me.current.impersonation}
        />
        <main className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-6 lg:px-8">{children}</main>
      </div>
    </div>
  );
}
