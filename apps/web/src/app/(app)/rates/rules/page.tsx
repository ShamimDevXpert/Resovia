import { moduleContext } from "@/components/rooms-rates/module-frame";
import { RulesScreen } from "@/components/rooms-rates/rules-screen";
import type { RatePlan, RoomType } from "@/components/rooms-rates/types";

export default async function RateRulesPage() {
  const frame = await moduleContext("rates", "rules", "rates:write");
  if (frame.kind === "blocked") return frame.page;
  const { ctx, header } = frame;
  const [plans, roomTypes] = await Promise.all([
    ctx.load<RatePlan[]>("/rate-plans"),
    ctx.load<RoomType[]>("/room-types"),
  ]);
  return (
    <div className="flex flex-col gap-6">
      {header}
      <RulesScreen
        propertyId={ctx.property.id}
        plans={plans}
        roomTypes={roomTypes}
        canWrite={ctx.canWrite}
      />
    </div>
  );
}
