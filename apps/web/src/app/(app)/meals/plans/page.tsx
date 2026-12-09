import { MealPlansScreen } from "@/components/meals/plans-screen";
import type { MealPlan } from "@/components/ops/types";
import { moduleContext } from "@/components/rooms-rates/module-frame";

export default async function MealPlansPage() {
  const frame = await moduleContext("meals", "plans", "rates:write");
  if (frame.kind === "blocked") return frame.page;
  const { ctx, header } = frame;
  const plans = await ctx.load<MealPlan[]>("/meals/plans");
  return (
    <div className="flex flex-col gap-6">
      {header}
      <MealPlansScreen propertyId={ctx.property.id} plans={plans} canWrite={ctx.canWrite} />
    </div>
  );
}
