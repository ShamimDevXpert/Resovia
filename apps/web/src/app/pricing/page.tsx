import type { Metadata } from "next";
import { PricingPage } from "@/components/billing/pricing-page";
import { getT } from "@/i18n/server";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT();
  return { title: t("pricing.metaTitle"), description: t("pricing.heroSub") };
}

/** Public plan comparison. Shows no amounts; owners see prices in Billing. */
export default function Pricing() {
  return <PricingPage />;
}
