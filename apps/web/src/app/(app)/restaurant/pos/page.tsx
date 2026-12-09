import { orderAbilities } from "@/components/restaurant/abilities";
import { restaurantFrame } from "@/components/restaurant/frame";
import { PosScreen } from "@/components/restaurant/pos-screen";
import type { PosBoard } from "@/components/restaurant/types";

type Props = { searchParams: Promise<{ outlet?: string }> };

export default async function RestaurantPosPage({ searchParams }: Props) {
  const frame = await restaurantFrame("pos", (await searchParams).outlet);
  if (frame.kind === "blocked") return frame.page;
  const board = await frame.ctx.load<PosBoard>(`${frame.api}/pos`);
  const abilities = await orderAbilities(frame.ctx, board.outlet, board.outlet.roundingPaisa);
  return (
    <div className="flex flex-col gap-6">
      {frame.header}
      <PosScreen propertyId={frame.ctx.property.id} board={board} abilities={abilities} />
    </div>
  );
}
