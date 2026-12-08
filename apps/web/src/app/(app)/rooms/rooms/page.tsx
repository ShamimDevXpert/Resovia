import { moduleContext } from "@/components/rooms-rates/module-frame";
import { RoomsScreen } from "@/components/rooms-rates/rooms-screen";
import type { Room, RoomType } from "@/components/rooms-rates/types";

export default async function RoomsPage() {
  const frame = await moduleContext("rooms", "rooms", "rooms:write");
  if (frame.kind === "blocked") return frame.page;
  const { ctx, header } = frame;
  const [rooms, roomTypes] = await Promise.all([
    ctx.load<Room[]>("/rooms"),
    ctx.load<RoomType[]>("/room-types"),
  ]);
  return (
    <div className="flex flex-col gap-6">
      {header}
      <RoomsScreen
        propertyId={ctx.property.id}
        rooms={rooms}
        roomTypes={roomTypes}
        canWrite={ctx.canWrite}
      />
    </div>
  );
}
