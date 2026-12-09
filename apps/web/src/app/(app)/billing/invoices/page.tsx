import { billingContext } from "@/components/billing/frame";
import { InvoicesScreen } from "@/components/billing/invoices-screen";

export default async function BillingInvoicesPage() {
  const { header, data, canManage } = await billingContext("invoices");
  return (
    <div className="flex flex-col gap-6">
      {header}
      <InvoicesScreen data={data} canManage={canManage} />
    </div>
  );
}
