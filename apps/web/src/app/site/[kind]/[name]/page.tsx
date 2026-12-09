import type { Metadata } from "next";
import { SiteHome } from "@/components/site/site-home";
import { getT } from "@/i18n/server";
import { loadSite, type SiteParams } from "./data";

type Props = { params: Promise<SiteParams> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { data } = await loadSite(params);
  return {
    title: { absolute: data.content.seo.title },
    description: data.content.seo.description,
  };
}

/** A property's public website (reached through its subdomain or custom domain). */
export default async function PropertySitePage({ params }: Props) {
  const { data, base } = await loadSite(params);
  const { t, locale } = await getT();
  return <SiteHome data={data} t={t} locale={locale} base={base} />;
}
