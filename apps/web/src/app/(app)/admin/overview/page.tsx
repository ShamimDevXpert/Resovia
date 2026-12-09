import { adminContext } from "@/components/admin/frame";
import { OverviewScreen } from "@/components/admin/overview-screen";
import type { Overview } from "@/components/admin/types";

export default async function AdminOverviewPage() {
  const { header, load } = await adminContext("overview");
  const data = await load<Overview>("/admin/overview");
  return (
    <div className="flex flex-col gap-6">
      {header}
      <OverviewScreen data={data} />
    </div>
  );
}
