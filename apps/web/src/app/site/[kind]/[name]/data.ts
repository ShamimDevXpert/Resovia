import "server-only";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import type { PublicSiteData } from "@/components/comms/types";
import { apiFetch } from "@/lib/api-server";

export type SiteParams = { kind: string; name: string };

/** Set by proxy.ts when it rewrote a site's own host onto /site/<kind>/<name>. */
export const SITE_HOST_HEADER = "x-resovia-site";

export async function loadSite(params: Promise<SiteParams>) {
  const { kind, name } = await params;
  if ((kind !== "subdomain" && kind !== "custom") || !/^[a-z0-9.-]{3,253}$/i.test(name)) notFound();
  const { status, data } = await apiFetch<PublicSiteData>(
    `/public/sites/${kind}/${encodeURIComponent(name.toLowerCase())}`,
  );
  if (status !== 200) notFound();
  const onOwnHost = (await headers()).get(SITE_HOST_HEADER) === "1";
  return {
    kind,
    name: name.toLowerCase(),
    data,
    base: onOwnHost ? "" : `/site/${kind}/${name}`,
  } as const;
}
