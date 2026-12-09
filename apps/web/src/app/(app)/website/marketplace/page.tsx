import {
  type CommissionMonth,
  type MarketplaceAdmin,
  MarketplaceScreen,
} from "@/components/comms/marketplace-screen";
import { moduleContext } from "@/components/rooms-rates/module-frame";

export default async function WebsiteMarketplacePage() {
  const frame = await moduleContext("website", "marketplace", "website:write");
  if (frame.kind === "blocked") return frame.page;
  const { ctx, header } = frame;
  const [admin, commissions] = await Promise.all([
    ctx.load<MarketplaceAdmin>("/marketplace"),
    ctx.load<CommissionMonth>("/marketplace/commissions"),
  ]);
  return (
    <div className="flex flex-col gap-6">
      {header}
      <MarketplaceScreen
        admin={admin}
        commissions={commissions}
        propertyId={ctx.property.id}
        canWrite={ctx.canWrite}
      />
    </div>
  );
}
