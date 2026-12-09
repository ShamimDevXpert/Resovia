import { restaurantFrame } from "@/components/restaurant/frame";
import { OverviewScreen } from "@/components/restaurant/overview-screen";
import type { Overview } from "@/components/restaurant/types";

type Props = { searchParams: Promise<{ outlet?: string }> };

export default async function RestaurantOverviewPage({ searchParams }: Props) {
  const frame = await restaurantFrame("overview", (await searchParams).outlet);
  if (frame.kind === "blocked") return frame.page;
  const data = await frame.ctx.load<Overview>(`${frame.api}/overview`);
  return (
    <div className="flex flex-col gap-6">
      {frame.header}
      <OverviewScreen propertyId={frame.ctx.property.id} data={data} outletQuery={frame.query} />
    </div>
  );
}
