import "server-only";
import { findModule, type Permission } from "@resovia/core";
import { EmptyState, PageHeader } from "@resovia/ui";
import Link from "next/link";
import { moduleContext, type ModuleContext } from "@/components/rooms-rates/module-frame";
import { getT } from "@/i18n/server";
import type { Outlet } from "./types";

const UUID = /^[0-9a-f-]{36}$/i;

export type RestaurantFrame =
  | { kind: "blocked"; page: React.ReactNode }
  | {
      kind: "ready";
      ctx: ModuleContext;
      header: React.ReactNode;
      outlet: Outlet;
      outlets: Outlet[];
      /** Prefix for outlet-scoped API paths: `/restaurant/outlets/<id>`. */
      api: string;
      /** `?outlet=<id>` when the outlet is not the first one, for links. */
      query: string;
    };

/**
 * Restaurant & Bar screens: the module frame plus the chosen outlet (from
 * `?outlet=`, else the first active one). The header reads "Property · Outlet".
 */
export async function restaurantFrame(
  tab: string,
  outletParam: string | undefined,
  writePermission: Permission = "restaurant:write",
  actions?: React.ReactNode,
): Promise<RestaurantFrame> {
  const frame = await moduleContext("restaurant", tab, writePermission);
  if (frame.kind === "blocked") return frame;
  const { ctx } = frame;
  const { t, locale } = await getT();
  const outlets = await ctx.load<Outlet[]>("/restaurant/outlets");
  const usable = outlets.filter((o) => o.isActive);
  const outlet =
    (outletParam && UUID.test(outletParam) && outlets.find((o) => o.id === outletParam)) ||
    usable[0] ||
    outlets[0];
  const mod = findModule("restaurant")!;
  const query = outlet && outlet.id !== (usable[0] ?? outlets[0])?.id ? `?outlet=${outlet.id}` : "";
  const header = (
    <PageHeader
      title={mod.label[locale]}
      subtitle={outlet ? `${ctx.property.name} · ${outlet.name}` : ctx.property.name}
      linkComponent={Link}
      actions={
        <div className="flex items-center gap-2">
          {outlets.length > 1 && (
            <nav aria-label={t("restaurant.outlet")} className="flex gap-1 rounded-lg bg-muted p-1">
              {outlets.map((o) => (
                <Link
                  key={o.id}
                  href={`/restaurant/${tab}?outlet=${o.id}`}
                  className={
                    o.id === outlet?.id
                      ? "rounded-md bg-card px-2.5 py-1 text-sm font-medium shadow-sm"
                      : "rounded-md px-2.5 py-1 text-sm text-muted-foreground hover:text-foreground"
                  }
                >
                  {o.name}
                </Link>
              ))}
            </nav>
          )}
          {actions}
        </div>
      }
      tabs={mod.tabs.map((x) => ({
        href: `/restaurant/${x.slug}${query}`,
        label: x.label[locale],
        active: x.slug === tab,
      }))}
    />
  );
  if (!outlet)
    return {
      kind: "blocked",
      page: (
        <div className="flex flex-col gap-6">
          {header}
          <EmptyState title={t("restaurant.noOutlet")} />
        </div>
      ),
    };
  return {
    kind: "ready",
    ctx,
    header,
    outlet,
    outlets,
    api: `/restaurant/outlets/${outlet.id}`,
    query,
  };
}
