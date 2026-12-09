import { redirect } from "next/navigation";
import { AppShell } from "@/components/shell/app-shell";
import { getMe } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const me = await getMe();
  if (!me) redirect("/sign-in");
  if (!me.current) redirect("/sign-up");
  const first = me.current.properties[0];
  if (
    first &&
    !first.onboardingCompletedAt &&
    !me.current.impersonation &&
    ["owner", "manager"].includes(me.current.role)
  ) {
    redirect(`/onboarding/${first.onboardingStep === "done" ? "type" : first.onboardingStep}`);
  }
  return <AppShell me={{ ...me, current: me.current }}>{children}</AppShell>;
}
