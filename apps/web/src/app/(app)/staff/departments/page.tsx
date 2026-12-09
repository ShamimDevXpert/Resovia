import { DepartmentsScreen } from "@/components/staff/departments-screen";
import { staffContext } from "@/components/staff/frame";
import type { Department } from "@/components/staff/types";

export default async function StaffDepartmentsPage() {
  const frame = await staffContext("departments");
  if (frame.kind === "blocked") return frame.page;
  const { ctx, header } = frame;
  const { departments } = await ctx.load<{ departments: Department[] }>("/departments");
  return (
    <div className="flex flex-col gap-6">
      {header}
      <DepartmentsScreen
        propertyId={ctx.property.id}
        departments={departments}
        abilities={ctx.abilities}
      />
    </div>
  );
}
