import { ClosedScreen } from "@/components/cashbox/closed-screen";
import type { ClosedDays } from "@/components/cashbox/types";
import { moduleContext } from "@/components/rooms-rates/module-frame";

export default async function CashboxClosedPage() {
  const frame = await moduleContext("cashbox", "closed", "cashbox:write");
  if (frame.kind === "blocked") return frame.page;
  const { ctx, header } = frame;
  const data = await ctx.load<ClosedDays>("/cashbox/closed-days?pageSize=100");
  return (
    <div className="flex flex-col gap-6">
      {header}
      <ClosedScreen
        propertyId={ctx.property.id}
        timeZone={ctx.property.timezone}
        data={data}
        canApprove={ctx.can("cashbox:approve")}
      />
    </div>
  );
}
