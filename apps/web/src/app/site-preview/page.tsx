import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { PublicSiteData } from "@/components/comms/types";
import { SiteHome } from "@/components/site/site-home";
import { getT } from "@/i18n/server";
import { apiFetch } from "@/lib/api-server";
import { currentProperty, getMe } from "@/lib/session";

export const metadata: Metadata = { title: "Website preview", robots: { index: false } };

/** The draft as visitors will see it, for staff only (signed in, website:read). */
export default async function SitePreviewPage() {
  const me = await getMe();
  if (!me?.current) notFound();
  const property = await currentProperty(me);
  if (!property) notFound();
  const { status, data } = await apiFetch<PublicSiteData>(
    `/properties/${property.id}/website/preview`,
  );
  if (status !== 200) notFound();
  const { t, locale } = await getT();
  return (
    <>
      <div className="sticky top-0 z-30 bg-amber-100 px-4 py-2 text-center text-sm text-amber-900">
        {t("website.previewBanner")}
      </div>
      <SiteHome
        data={{ ...data, bookingEnabled: false }}
        t={t}
        locale={locale}
        base="/site-preview"
      />
    </>
  );
}
