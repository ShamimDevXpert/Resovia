import { isIsoDate } from "@resovia/core/rates";
import { staffContext } from "@/components/staff/frame";
import { ScheduleScreen } from "@/components/staff/schedule-screen";
import type { WeekSchedule } from "@/components/staff/types";

type Props = { searchParams: Promise<{ week?: string }> };

export default async function StaffSchedulePage({ searchParams }: Props) {
  const frame = await staffContext("schedule");
  if (frame.kind === "blocked") return frame.page;
  const { ctx, header } = frame;
  const sp = await searchParams;
  const week = await ctx.load<WeekSchedule>(
    `/schedule${sp.week && isIsoDate(sp.week) ? `?week=${sp.week}` : ""}`,
  );
  return (
    <div className="flex flex-col gap-6">
      {header}
      <ScheduleScreen propertyId={ctx.property.id} week={week} abilities={ctx.abilities} />
    </div>
  );
}
