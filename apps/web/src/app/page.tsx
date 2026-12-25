import type { Metadata } from "next";
import type { PricingData } from "@/components/billing/types";
import { LandingPage } from "@/components/landing/landing-page";
import { getT } from "@/i18n/server";
import { apiFetch } from "@/lib/api-server";
import { getMe } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT();
  return {
    title: { absolute: t("landing.metaTitle") },
    description: t("landing.metaDescription"),
  };
}

/** Public home page. Prices come from the same plans table invoices use. */
export default async function Home() {
  const [{ status, data }, me] = await Promise.all([
    apiFetch<PricingData>("/pricing/plans"),
    getMe(),
  ]);
  if (status !== 200) throw new Error("Pricing is unavailable");
  return <LandingPage data={data} signedIn={me !== null} />;
}
