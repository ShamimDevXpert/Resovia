import "server-only";
import { findModule } from "@resovia/core";
import { PageHeader } from "@resovia/ui";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getT } from "@/i18n/server";
import { apiFetch } from "@/lib/api-server";
import { getMe } from "@/lib/session";

/** Platform Admin pages: 404 for anyone but a platform super-admin. */
export async function adminContext(
  tab: "overview" | "tenants" | "plans" | "audit",
  subtitle?: string,
) {
  const mod = findModule("admin")!;
  const me = await getMe();
  if (!me?.user.isPlatformAdmin) notFound();
  const { locale } = await getT();
  const header = (
    <PageHeader
      title={mod.label[locale]}
      subtitle={subtitle ?? "Resovia"}
      linkComponent={Link}
      tabs={mod.tabs.map((x) => ({
        href: `${mod.href}/${x.slug}`,
        label: x.label[locale],
        active: x.slug === tab,
      }))}
    />
  );
  const load = async <T,>(path: string): Promise<T> => {
    const { status, data } = await apiFetch<T>(path);
    if (status === 404) notFound();
    if (status !== 200) throw new Error(`GET ${path} failed with ${status}`);
    return data;
  };
  return { header, locale, load, me };
}
