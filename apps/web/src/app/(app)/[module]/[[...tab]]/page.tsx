import { findModule } from "@resovia/core";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { ModulePlaceholder } from "@/components/module-placeholder";
import { getLocale } from "@/i18n/server";
import { currentProperty, getMe } from "@/lib/session";

type Props = { params: Promise<{ module: string; tab?: string[] }> };

/**
 * Catch-all for every module in the registry. A module's real screens are added
 * as static routes (e.g. app/(app)/bookings/calendar/page.tsx), which Next.js
 * matches before this dynamic route, so modules replace placeholders one by one.
 */
export default async function ModulePage({ params }: Props) {
  const { module: id, tab } = await params;
  const mod = findModule(id);
  const me = await getMe();
  if (!mod || !me?.current) notFound();
  if (mod.platformOnly && !me.user.isPlatformAdmin) notFound();

  const [tabSlug, ...rest] = tab ?? [];
  if (!tabSlug) redirect(`${mod.href}/${mod.tabs[0]!.slug}`);
  if (rest.length || !mod.tabs.some((t) => t.slug === tabSlug)) notFound();

  const property = await currentProperty(me);
  const locked = mod.feature !== null && !me.current.features.includes(mod.feature);
  const subtitle = property?.name ?? me.current.tenantName;
  return <ModulePlaceholder mod={mod} activeTab={tabSlug} subtitle={subtitle} locked={locked} />;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { module: id } = await params;
  const mod = findModule(id);
  return { title: mod ? mod.label[await getLocale()] : "Not found" };
}
