import { adminContext } from "@/components/admin/frame";
import { TenantsScreen } from "@/components/admin/tenants-screen";
import type { TenantRow } from "@/components/admin/types";

export default async function AdminTenantsPage() {
  const { header, load } = await adminContext("tenants");
  const rows = await load<TenantRow[]>("/admin/tenants");
  return (
    <div className="flex flex-col gap-6">
      {header}
      <TenantsScreen rows={rows} />
    </div>
  );
}
