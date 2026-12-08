import { moduleContext } from "@/components/rooms-rates/module-frame";
import { RoomTypesScreen } from "@/components/rooms-rates/room-types-screen";
import type { RoomType } from "@/components/rooms-rates/types";

export default async function RoomTypesPage() {
  const frame = await moduleContext("rooms", "types", "rooms:write");
  if (frame.kind === "blocked") return frame.page;
  const { ctx, header } = frame;
  const roomTypes = await ctx.load<RoomType[]>("/room-types");
  return (
    <div className="flex flex-col gap-6">
      {header}
      <RoomTypesScreen propertyId={ctx.property.id} roomTypes={roomTypes} canWrite={ctx.canWrite} />
    </div>
  );
}
