import { PnlScreen } from "@/components/finance/pnl-screen";
import type { ProfitAndLoss } from "@/components/ops/types";
import { moduleContext } from "@/components/rooms-rates/module-frame";

type Props = { searchParams: Promise<{ year?: string }> };

/** A year from the URL, kept within ten years back and one ahead. */
const pnlYear = (raw: string | undefined, today: number): number | null => {
  const y = Number(raw);
  return Number.isInteger(y) && y >= today - 10 && y <= today + 1 ? y : null;
};

export default async function ProfitAndLossPage({ searchParams }: Props) {
  const frame = await moduleContext("finance", "pnl", "finance:write");
  if (frame.kind === "blocked") return frame.page;
  const { ctx, header } = frame;
  const { year } = await searchParams;
  const first = await ctx.load<ProfitAndLoss>("/finance/pnl");
  const thisYear = Number(first.today.slice(0, 4));
  const wanted = pnlYear(year, thisYear);
  const pnl =
    wanted && wanted !== first.year
      ? await ctx.load<ProfitAndLoss>(`/finance/pnl?year=${wanted}`)
      : first;
  const years = Array.from({ length: 6 }, (_, i) => thisYear - i);
  return (
    <div className="flex flex-col gap-6">
      {header}
      <PnlScreen propertyId={ctx.property.id} pnl={pnl} years={years} />
    </div>
  );
}
