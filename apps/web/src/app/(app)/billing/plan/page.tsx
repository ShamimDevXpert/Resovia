import { billingContext } from "@/components/billing/frame";
import { PlanScreen } from "@/components/billing/plan-screen";

type Props = { searchParams: Promise<{ payment?: string }> };

export default async function BillingPlanPage({ searchParams }: Props) {
  const { header, data, canManage } = await billingContext("plan");
  const { payment } = await searchParams;
  const result =
    payment === "succeeded" || payment === "failed" || payment === "cancelled" ? payment : null;
  return (
    <div className="flex flex-col gap-6">
      {header}
      <PlanScreen data={data} canManage={canManage} paymentResult={result} />
    </div>
  );
}
