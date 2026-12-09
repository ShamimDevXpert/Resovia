import { ChecklistsScreen } from "@/components/housekeeping/checklists-screen";
import type { ChecklistTemplate } from "@/components/housekeeping/types";
import { moduleContext } from "@/components/rooms-rates/module-frame";

export default async function HousekeepingChecklistsPage() {
  const frame = await moduleContext("housekeeping", "checklists", "housekeeping:inspect");
  if (frame.kind === "blocked") return frame.page;
  const { ctx, header } = frame;
  const [templates, roomTypes] = await Promise.all([
    ctx.load<ChecklistTemplate[]>("/housekeeping/checklists"),
    ctx.load<{ id: string; name: string; isActive: boolean }[]>("/room-types"),
  ]);
  return (
    <div className="flex flex-col gap-6">
      {header}
      <ChecklistsScreen
        propertyId={ctx.property.id}
        templates={templates}
        roomTypes={roomTypes.filter((r) => r.isActive).map((r) => ({ id: r.id, name: r.name }))}
        canEdit={ctx.canWrite}
      />
    </div>
  );
}
