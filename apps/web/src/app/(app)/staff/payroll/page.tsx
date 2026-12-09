import { isMonth } from "@resovia/core/staff";
import { EmptyState } from "@resovia/ui";
import { LockIcon } from "lucide-react";
import { getT } from "@/i18n/server";
import { staffContext } from "@/components/staff/frame";
import { PayrollScreen } from "@/components/staff/payroll-screen";
import type { PayrollPreview } from "@/components/staff/types";

type Props = { searchParams: Promise<{ month?: string }> };

export default async function StaffPayrollPage({ searchParams }: Props) {
  const frame = await staffContext("payroll");
  if (frame.kind === "blocked") return frame.page;
  const { ctx, header } = frame;
  const { t } = await getT();
  if (!ctx.abilities.canPayroll) {
    return (
      <div className="flex flex-col gap-6">
        {header}
        <EmptyState icon={<LockIcon />} title={t("staff.pay.noAccess")} />
      </div>
    );
  }
  const sp = await searchParams;
  const month = sp.month && isMonth(sp.month) ? sp.month : ctx.mode.today.slice(0, 7);
  const data = await ctx.load<PayrollPreview>(`/payroll?month=${month}`);
  return (
    <div className="flex flex-col gap-6">
      {header}
      <PayrollScreen propertyId={ctx.property.id} data={data} today={ctx.mode.today} />
    </div>
  );
}
