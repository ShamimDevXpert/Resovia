import type { WebsiteAdmin } from "@/components/comms/types";
import { RoomsOffersScreen } from "@/components/comms/website-screens";
import { moduleContext } from "@/components/rooms-rates/module-frame";

export default async function WebsiteRoomsOffersScreenPage() {
  const frame = await moduleContext("website", "rooms", "website:write");
  if (frame.kind === "blocked") return frame.page;
  const { ctx, header } = frame;
  const admin = await ctx.load<WebsiteAdmin>("/website");
  return (
    <div className="flex flex-col gap-6">
      {header}
      <RoomsOffersScreen admin={admin} propertyId={ctx.property.id} canWrite={ctx.canWrite} />
    </div>
  );
}
