import { notFound } from "next/navigation";
import { adminContext } from "@/components/admin/frame";
import { TenantDetail, type TenantDetailData } from "@/components/admin/tenant-detail";

type Props = { params: Promise<{ tenantId: string }> };

export default async function AdminTenantPage({ params }: Props) {
  const { tenantId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(tenantId)) notFound();
  const { header, load } = await adminContext("tenants");
  const data = await load<TenantDetailData>(`/admin/tenants/${tenantId}`);
  return (
    <div className="flex flex-col gap-6">
      {header}
      <TenantDetail data={data} />
    </div>
  );
}
