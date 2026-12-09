import { adminContext } from "@/components/admin/frame";
import { PlansScreen } from "@/components/admin/plans-screen";
import type { PlanJson } from "@/components/billing/types";

export default async function AdminPlansPage() {
  const { header, load } = await adminContext("plans");
  const plans = await load<PlanJson[]>("/admin/plans");
  return (
    <div className="flex flex-col gap-6">
      {header}
      <PlansScreen plans={plans} />
    </div>
  );
}
