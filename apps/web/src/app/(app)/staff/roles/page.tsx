import { RolesScreen } from "@/components/staff/departments-screen";
import { staffContext } from "@/components/staff/frame";
import type { RoleInfo } from "@/components/staff/types";

export default async function StaffRolesPage() {
  const frame = await staffContext("roles");
  if (frame.kind === "blocked") return frame.page;
  const { roles } = await frame.ctx.load<{ roles: RoleInfo[] }>("/roles");
  return (
    <div className="flex flex-col gap-6">
      {frame.header}
      <RolesScreen roles={roles} />
    </div>
  );
}
