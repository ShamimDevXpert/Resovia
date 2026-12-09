import type { ServiceItem } from "@/components/ops/types";
import { moduleContext } from "@/components/rooms-rates/module-frame";
import { PriceListScreen } from "@/components/services/price-list-screen";

export default async function ServicePriceListPage() {
  const frame = await moduleContext("services", "services", "services:write");
  if (frame.kind === "blocked") return frame.page;
  const { ctx, header } = frame;
  const services = await ctx.load<ServiceItem[]>("/services/items");
  return (
    <div className="flex flex-col gap-6">
      {header}
      <PriceListScreen propertyId={ctx.property.id} services={services} canWrite={ctx.canWrite} />
    </div>
  );
}
