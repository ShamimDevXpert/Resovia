import { ORDER_STATUSES, ORDER_TYPES } from "@resovia/core/restaurant";
import { orderAbilities } from "@/components/restaurant/abilities";
import { restaurantFrame } from "@/components/restaurant/frame";
import { OrdersScreen } from "@/components/restaurant/orders-screen";
import type { OrderPage, PosBoard } from "@/components/restaurant/types";

type Props = {
  searchParams: Promise<{
    outlet?: string;
    status?: string;
    type?: string;
    date?: string;
    q?: string;
    page?: string;
  }>;
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export default async function RestaurantOrdersPage({ searchParams }: Props) {
  const sp = await searchParams;
  const frame = await restaurantFrame("orders", sp.outlet);
  if (frame.kind === "blocked") return frame.page;
  const filters = {
    status: sp.status === "live" || ORDER_STATUSES.includes(sp.status as never) ? sp.status! : "",
    type: ORDER_TYPES.includes(sp.type as never) ? sp.type! : "",
    date: sp.date && DATE.test(sp.date) ? sp.date : "",
    q: (sp.q ?? "").slice(0, 60),
  };
  const query = new URLSearchParams();
  for (const [k, v] of Object.entries(filters)) if (v) query.set(k, v);
  query.set("page", String(Math.max(1, Number(sp.page) || 1)));
  const [data, board] = await Promise.all([
    frame.ctx.load<OrderPage>(`${frame.api}/orders?${query.toString()}`),
    frame.ctx.load<PosBoard>(`${frame.api}/pos`),
  ]);
  const abilities = await orderAbilities(frame.ctx, board.outlet, board.outlet.roundingPaisa);
  return (
    <div className="flex flex-col gap-6">
      {frame.header}
      <OrdersScreen
        propertyId={frame.ctx.property.id}
        timeZone={frame.ctx.property.timezone}
        data={data}
        filters={filters}
        outletQuery={frame.query}
        abilities={abilities}
      />
    </div>
  );
}
