import { restaurantFrame } from "@/components/restaurant/frame";
import { SettingsScreen } from "@/components/restaurant/settings-screen";

type Props = { searchParams: Promise<{ outlet?: string }> };

export default async function RestaurantSettingsPage({ searchParams }: Props) {
  const frame = await restaurantFrame("settings", (await searchParams).outlet, "restaurant:manage");
  if (frame.kind === "blocked") return frame.page;
  return (
    <div className="flex flex-col gap-6">
      {frame.header}
      <SettingsScreen
        key={`${frame.outlet.id}:${frame.outlet.version}`}
        propertyId={frame.ctx.property.id}
        outlet={frame.outlet}
        canManage={frame.ctx.canWrite}
      />
    </div>
  );
}
