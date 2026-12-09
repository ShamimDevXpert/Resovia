import { AutomationsScreen } from "@/components/comms/communication-screens";
import type { CommsOverview } from "@/components/comms/types";
import { moduleContext } from "@/components/rooms-rates/module-frame";

export default async function MessageAutomationsPage() {
  const frame = await moduleContext("communication", "automations", "communication:write");
  if (frame.kind === "blocked") return frame.page;
  const { ctx, header } = frame;
  const overview = await ctx.load<CommsOverview>("/communication/overview");
  return (
    <div className="flex flex-col gap-6">
      {header}
      <AutomationsScreen propertyId={ctx.property.id} overview={overview} canWrite={ctx.canWrite} />
    </div>
  );
}
