import { SERVICE_KINDS } from "@resovia/core/services";
import { isIsoDate } from "@resovia/core/rates";
import type { ServiceDesk, ServiceOrders } from "@/components/ops/types";
import { moduleContext } from "@/components/rooms-rates/module-frame";
import { SalesScreen, type SalesQuery } from "@/components/services/sales-screen";

type Props = { searchParams: Promise<Record<string, string | undefined>> };

export default async function ServiceSalesPage({ searchParams }: Props) {
  const frame = await moduleContext("services", "orders", "services:write");
  if (frame.kind === "blocked") return frame.page;
  const { ctx, header } = frame;
  const sp = await searchParams;
  const query: SalesQuery = {
    from: sp.from && isIsoDate(sp.from) ? sp.from : undefined,
    to: sp.to && isIsoDate(sp.to) ? sp.to : undefined,
    kind: sp.kind && (SERVICE_KINDS as readonly string[]).includes(sp.kind) ? sp.kind : undefined,
  };
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v) params.set(k, v);
  params.set("page", String(Math.max(1, Number(sp.page) || 1)));
  const data = await ctx.load<ServiceOrders>(`/services/orders?${params.toString()}`);
  const desk = ctx.canWrite ? await ctx.load<ServiceDesk>("/services/desk") : null;
  return (
    <div className="flex flex-col gap-6">
      {header}
      <SalesScreen
        propertyId={ctx.property.id}
        timeZone={ctx.property.timezone}
        data={data}
        desk={desk}
        query={query}
        canWrite={ctx.canWrite}
      />
    </div>
  );
}
