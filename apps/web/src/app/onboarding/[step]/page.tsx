import { notFound, redirect } from "next/navigation";
import { getT } from "@/i18n/server";
import { getMe } from "@/lib/session";
import { ONBOARDING_STEPS, type OnboardingStep } from "./steps";
import { Wizard } from "./wizard";

export const dynamic = "force-dynamic";
export const metadata = { title: "Set up" };

export default async function OnboardingPage({ params }: { params: Promise<{ step: string }> }) {
  const { step } = await params;
  if (!ONBOARDING_STEPS.includes(step as OnboardingStep)) notFound();
  const me = await getMe();
  if (!me) redirect("/sign-in?next=/onboarding/type");
  if (!me.current) redirect("/sign-up");
  if (!["owner", "manager"].includes(me.current.role)) redirect("/dashboard");
  const property = me.current.properties[0];
  if (!property) redirect("/dashboard");
  const { t } = await getT();
  return (
    <div className="flex flex-col gap-6">
      <div>
        <p className="text-sm font-medium text-primary">
          {t("onboarding.step", { n: ONBOARDING_STEPS.indexOf(step as OnboardingStep) + 1 })}
        </p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">{t("onboarding.title")}</h1>
      </div>
      <Wizard step={step as OnboardingStep} property={property} />
    </div>
  );
}
