import { CategoriesScreen } from "@/components/expenses/categories-screen";
import type { ExpenseCategory } from "@/components/ops/types";
import { moduleContext } from "@/components/rooms-rates/module-frame";

export default async function ExpenseCategoriesPage() {
  const frame = await moduleContext("expenses", "categories", "expenses:write");
  if (frame.kind === "blocked") return frame.page;
  const { ctx, header } = frame;
  const categories = await ctx.load<ExpenseCategory[]>("/expense-categories");
  return (
    <div className="flex flex-col gap-6">
      {header}
      <CategoriesScreen
        propertyId={ctx.property.id}
        categories={categories}
        canWrite={ctx.canWrite}
      />
    </div>
  );
}
