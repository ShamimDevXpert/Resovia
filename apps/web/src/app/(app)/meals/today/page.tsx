import { isIsoDate } from "@resovia/core/rates";
import { MealCountScreen } from "@/components/meals/count-screen";
import type { MealCountData } from "@/components/ops/types";
import { moduleContext } from "@/components/rooms-rates/module-frame";

type Props = { searchParams: Promise<{ date?: string }> };

export default async function KitchenCountPage({ searchParams }: Props) {
  const frame = await moduleContext("meals", "today", "meals:write");
  if (frame.kind === "blocked") return frame.page;
  const { ctx, header } = frame;
  const { date } = await searchParams;
  const data = await ctx.load<MealCountData>(
    `/meals/count${date && isIsoDate(date) ? `?date=${date}` : ""}`,
  );
  return (
    <div className="flex flex-col gap-6">
      {header}
      <MealCountScreen data={data} />
    </div>
  );
}
