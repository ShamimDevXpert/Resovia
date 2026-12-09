import { restaurantFrame } from "@/components/restaurant/frame";
import { ReportsScreen } from "@/components/restaurant/reports-screen";
import type { Overview, RestaurantReport } from "@/components/restaurant/types";

type Props = { searchParams: Promise<{ outlet?: string; from?: string; to?: string }> };
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const shift = (date: string, days: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

export default async function RestaurantReportsPage({ searchParams }: Props) {
  const sp = await searchParams;
  const frame = await restaurantFrame("reports", sp.outlet);
  if (frame.kind === "blocked") return frame.page;
  let from = sp.from && DATE.test(sp.from) ? sp.from : null;
  let to = sp.to && DATE.test(sp.to) ? sp.to : null;
  if (!from || !to) {
    const { businessDate } = await frame.ctx.load<Overview>(`${frame.api}/overview`);
    to ??= businessDate;
    from ??= shift(to, -6);
  }
  if (from > to) [from, to] = [to, from];
  const data = await frame.ctx.load<RestaurantReport>(`${frame.api}/reports?from=${from}&to=${to}`);
  return (
    <div className="flex flex-col gap-6">
      {frame.header}
      <ReportsScreen data={data} outletId={frame.query ? frame.outlet.id : null} />
    </div>
  );
}
