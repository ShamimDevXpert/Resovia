import { adminContext } from "@/components/admin/frame";
import { AuditScreen } from "@/components/admin/audit-screen";
import type { AuditRow } from "@/components/admin/types";

export default async function AdminAuditPage() {
  const { header, load } = await adminContext("audit");
  const rows = await load<AuditRow[]>("/admin/audit");
  return (
    <div className="flex flex-col gap-6">
      {header}
      <AuditScreen rows={rows} />
    </div>
  );
}
