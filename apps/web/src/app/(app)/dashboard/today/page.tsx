import { dashboardFrame } from "@/components/dashboard/frame";
import { DashboardToday } from "@/components/dashboard/today";

export default async function DashboardTodayPage() {
  const frame = await dashboardFrame("today");
  if (frame.kind === "blocked") return frame.page;
  return (
    <div className="flex flex-col gap-6">
      {frame.header}
      <DashboardToday
        data={frame.data}
        t={frame.t}
        locale={frame.locale}
        canSeeMoney={frame.canSeeMoney}
      />
    </div>
  );
}
