import { LEAVE_STATUSES, type LeaveStatus } from "@resovia/core/staff";
import { staffContext } from "@/components/staff/frame";
import { LeaveScreen } from "@/components/staff/leave-screen";
import type { LeaveOverview, PeopleData } from "@/components/staff/types";

type Props = { searchParams: Promise<{ status?: string }> };

export default async function StaffLeavePage({ searchParams }: Props) {
  const frame = await staffContext("leave");
  if (frame.kind === "blocked") return frame.page;
  const { ctx, header } = frame;
  const sp = await searchParams;
  const status: LeaveStatus | "all" = (LEAVE_STATUSES as readonly string[]).includes(
    sp.status ?? "",
  )
    ? (sp.status as LeaveStatus)
    : "all";
  const [data, people] = await Promise.all([
    ctx.load<LeaveOverview>(`/leave?status=${status}`),
    ctx.load<PeopleData>("/people"),
  ]);
  return (
    <div className="flex flex-col gap-6">
      {header}
      <LeaveScreen
        propertyId={ctx.property.id}
        data={data}
        status={status}
        people={people.people.map((p) => ({
          id: p.id,
          name: p.name,
          employeeCode: p.employeeCode,
        }))}
        abilities={ctx.abilities}
      />
    </div>
  );
}
