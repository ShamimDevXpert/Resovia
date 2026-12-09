import { MaintenanceScreen } from "@/components/housekeeping/maintenance-screen";
import type { TicketList } from "@/components/housekeeping/types";
import { moduleContext } from "@/components/rooms-rates/module-frame";

type Props = { searchParams: Promise<{ status?: string }> };

export default async function HousekeepingMaintenancePage({ searchParams }: Props) {
  const frame = await moduleContext("housekeeping", "maintenance", "housekeeping:write");
  if (frame.kind === "blocked") return frame.page;
  const { ctx, header } = frame;
  const { status } = await searchParams;
  const filter = status === "closed" || status === "all" ? status : "open";
  const [data, rooms, types] = await Promise.all([
    ctx.load<TicketList>(`/housekeeping/maintenance?status=${filter}`),
    ctx.load<{ id: string; number: string; roomTypeId: string; isActive: boolean }[]>("/rooms"),
    ctx.load<{ id: string; name: string }[]>("/room-types"),
  ]);
  const typeName = new Map(types.map((x) => [x.id, x.name]));
  const roomOptions = rooms
    .filter((r) => r.isActive)
    .map((r) => ({ id: r.id, number: r.number, roomTypeName: typeName.get(r.roomTypeId) ?? "" }))
    .sort((a, b) => a.number.localeCompare(b.number, "en", { numeric: true }));
  return (
    <div className="flex flex-col gap-6">
      {header}
      <MaintenanceScreen
        propertyId={ctx.property.id}
        timeZone={ctx.property.timezone}
        data={data}
        rooms={roomOptions}
        filter={filter}
        abilities={{
          userId: ctx.userId,
          canWrite: ctx.canWrite,
          canInspect: ctx.can("housekeeping:inspect"),
        }}
      />
    </div>
  );
}
