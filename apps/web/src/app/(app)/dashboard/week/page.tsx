import { dashboardFrame } from "@/components/dashboard/frame";
import { DashboardWeek } from "@/components/dashboard/week";

export default async function DashboardWeekPage() {
  const frame = await dashboardFrame("week");
  if (frame.kind === "blocked") return frame.page;
  return (
    <div className="flex flex-col gap-6">
      {frame.header}
      <DashboardWeek
        data={frame.data}
        t={frame.t}
        locale={frame.locale}
        canSeeMoney={frame.canSeeMoney}
      />
    </div>
  );
}
