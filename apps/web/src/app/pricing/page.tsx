import type { Metadata } from "next";
import { PricingPage } from "@/components/billing/pricing-page";
import type { PricingData } from "@/components/billing/types";
import { getT } from "@/i18n/server";
import { apiFetch } from "@/lib/api-server";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT();
  return { title: t("pricing.metaTitle"), description: t("pricing.heroSub") };
}

/** Public pricing for resovia.app: read from the same plans table invoices use. */
export default async function Pricing() {
  const { status, data } = await apiFetch<PricingData>("/pricing/plans");
  if (status !== 200) throw new Error("Pricing is unavailable");
  return <PricingPage data={data} />;
}
