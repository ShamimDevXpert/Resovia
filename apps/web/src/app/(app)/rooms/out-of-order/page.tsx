import { todayIn } from "@resovia/core/rates";
import { BlocksScreen } from "@/components/rooms-rates/blocks-screen";
import { moduleContext } from "@/components/rooms-rates/module-frame";
import type { Room, RoomBlock, RoomType } from "@/components/rooms-rates/types";

export default async function OutOfOrderPage() {
  const frame = await moduleContext("rooms", "out-of-order", "rooms:write");
  if (frame.kind === "blocked") return frame.page;
  const { ctx, header } = frame;
  const [blocks, rooms, roomTypes] = await Promise.all([
    ctx.load<RoomBlock[]>("/room-blocks"),
    ctx.load<Room[]>("/rooms"),
    ctx.load<RoomType[]>("/room-types"),
  ]);
  return (
    <div className="flex flex-col gap-6">
      {header}
      <BlocksScreen
        propertyId={ctx.property.id}
        blocks={blocks}
        rooms={rooms}
        roomTypes={roomTypes}
        today={todayIn(ctx.property.timezone)}
        canWrite={ctx.canWrite}
      />
    </div>
  );
}
