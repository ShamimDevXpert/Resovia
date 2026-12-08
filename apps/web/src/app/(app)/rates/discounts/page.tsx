import { DiscountsScreen } from "@/components/rooms-rates/discounts-screen";
import { moduleContext } from "@/components/rooms-rates/module-frame";
import type { Discount, RoomType } from "@/components/rooms-rates/types";

export default async function DiscountsPage() {
  const frame = await moduleContext("rates", "discounts", "rates:write");
  if (frame.kind === "blocked") return frame.page;
  const { ctx, header } = frame;
  const [discounts, roomTypes] = await Promise.all([
    ctx.load<Discount[]>("/discounts"),
    ctx.load<RoomType[]>("/room-types"),
  ]);
  return (
    <div className="flex flex-col gap-6">
      {header}
      <DiscountsScreen
        propertyId={ctx.property.id}
        discounts={discounts}
        roomTypes={roomTypes}
        canWrite={ctx.canWrite}
      />
    </div>
  );
}
