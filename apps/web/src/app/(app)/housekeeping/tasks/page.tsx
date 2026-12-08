import { HistoryScreen } from "@/components/housekeeping/history-screen";
import { TasksScreen } from "@/components/housekeeping/tasks-screen";
import type { HkBoard, HkHistory } from "@/components/housekeeping/types";
import { moduleContext } from "@/components/rooms-rates/module-frame";

type Props = {
  searchParams: Promise<{
    view?: string;
    layout?: string;
    q?: string;
    staff?: string;
    page?: string;
  }>;
};

export default async function HousekeepingTasksPage({ searchParams }: Props) {
  const frame = await moduleContext("housekeeping", "tasks", "housekeeping:write");
  if (frame.kind === "blocked") return frame.page;
  const { ctx, header } = frame;
  const sp = await searchParams;

  if (sp.view === "history") {
    const page = Math.max(1, Number(sp.page) || 1);
    const history = await ctx.load<HkHistory>(`/housekeeping/history?page=${page}`);
    return (
      <div className="flex flex-col gap-6">
        {header}
        <HistoryScreen data={history} timeZone={ctx.property.timezone} />
      </div>
    );
  }

  const query = new URLSearchParams();
  if (sp.q) query.set("q", sp.q.slice(0, 100));
  if (sp.staff) query.set("staffId", sp.staff.slice(0, 100));
  const board = await ctx.load<HkBoard>(`/housekeeping/tasks?${query.toString()}`);
  return (
    <div className="flex flex-col gap-6">
      {header}
      <TasksScreen
        propertyId={ctx.property.id}
        board={board}
        view={sp.layout === "list" ? "list" : "cards"}
        abilities={{
          userId: ctx.userId,
          canWrite: ctx.canWrite,
          canInspect: ctx.can("housekeeping:inspect"),
        }}
      />
    </div>
  );
}
