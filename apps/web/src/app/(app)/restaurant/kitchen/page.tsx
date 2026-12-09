import { STATIONS } from "@resovia/core/restaurant";
import { restaurantFrame } from "@/components/restaurant/frame";
import { KdsScreen } from "@/components/restaurant/kds-screen";
import type { Kds } from "@/components/restaurant/types";

type Props = { searchParams: Promise<{ outlet?: string; station?: string }> };

export default async function RestaurantKitchenPage({ searchParams }: Props) {
  const sp = await searchParams;
  const frame = await restaurantFrame("kitchen", sp.outlet, "kitchen:write");
  if (frame.kind === "blocked") return frame.page;
  const station = STATIONS.includes(sp.station as never) ? sp.station! : "all";
  const data = await frame.ctx.load<Kds>(`${frame.api}/kds?station=${station}`);
  const outletParam = frame.query ? `&outlet=${frame.outlet.id}` : "";
  return (
    <div className="flex flex-col gap-6">
      {frame.header}
      <KdsScreen
        propertyId={frame.ctx.property.id}
        data={data}
        canBump={frame.ctx.can("kitchen:write") || frame.ctx.can("restaurant:write")}
        stationHref={`/restaurant/kitchen?station=`}
        outletParam={outletParam}
      />
    </div>
  );
}
