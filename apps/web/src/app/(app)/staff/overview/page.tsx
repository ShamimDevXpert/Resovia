import { staffContext } from "@/components/staff/frame";
import { OverviewScreen } from "@/components/staff/overview-screen";
import type { Overview } from "@/components/staff/types";

export default async function StaffOverviewPage() {
  const frame = await staffContext("overview");
  if (frame.kind === "blocked") return frame.page;
  const data = await frame.ctx.load<Overview>("/overview");
  return (
    <div className="flex flex-col gap-6">
      {frame.header}
      <OverviewScreen data={data} />
    </div>
  );
}
