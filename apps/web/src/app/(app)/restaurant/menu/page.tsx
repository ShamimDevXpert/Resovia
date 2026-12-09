import { restaurantFrame } from "@/components/restaurant/frame";
import { MenuScreen } from "@/components/restaurant/menu-screen";
import type { MenuCategory } from "@/components/restaurant/types";

type Props = { searchParams: Promise<{ outlet?: string }> };

export default async function RestaurantMenuPage({ searchParams }: Props) {
  const frame = await restaurantFrame("menu", (await searchParams).outlet, "restaurant:manage");
  if (frame.kind === "blocked") return frame.page;
  const menu = await frame.ctx.load<MenuCategory[]>(`${frame.api}/menu?all=true`);
  return (
    <div className="flex flex-col gap-6">
      {frame.header}
      <MenuScreen
        propertyId={frame.ctx.property.id}
        outletId={frame.outlet.id}
        menu={menu}
        canManage={frame.ctx.canWrite}
      />
    </div>
  );
}
