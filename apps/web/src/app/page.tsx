import type { Metadata } from "next";
import { LandingPage } from "@/components/landing/landing-page";
import { getT } from "@/i18n/server";
import { getMe } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT();
  return {
    title: { absolute: t("landing.metaTitle") },
    description: t("landing.metaDescription"),
  };
}

/** Public home page. */
export default async function Home() {
  const me = await getMe();
  return <LandingPage signedIn={me !== null} />;
}
